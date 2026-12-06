import {
  deserializeSingleEntity,
  envelopeEntityName,
  NotFound,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  COMMAND_INBOX_COLLECTION,
  drainOutboxNow,
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  EventBusTag,
  EventSourceTag,
  type OutboxEvent,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import {
  drawOrderNumber,
  ORDER_ADJUSTED,
  ORDER_CANCELLED,
  ORDER_DISPATCHED,
  ORDER_FULFILLED,
  ORDER_PAYMENT_CONFIRMED,
  ORDER_PLACED,
  ORDER_RETURNED,
  orderAudience,
  orderEventDataOf,
  orderReturnedDataOf,
} from '@r10c/business-ts-order-contracts';
import {
  type CancellationClaim,
  CheckoutGroup,
  CheckoutGroupStoreTag,
  FISCAL_DUE_STATUSES,
  type GroupOpening,
  MOVE_STAMP_OF,
  type OrderPlacement,
  type OrderStatus,
  orderStatusAfter,
  type PaymentEvidence,
  PENDING_ADJUSTMENT,
  ProductOrder,
  ProductOrderStoreTag,
  ProductReturn,
  REPLACEABLE_ADJUSTMENT,
  RETURNABLE_STATUSES,
  type ReturnClaim,
  returnedStatusOf,
  statusesBefore,
} from '@r10c/business-ts-order-management';
import { Effect, Layer, Option, Predicate } from 'effect';
import type { ClientSession, Db } from 'mongodb';

import { MongoProductRatingStoreLayer } from './product-rating-store.js';
import { MongoReturnRequestStoreLayer } from './return-request-store.js';

export const ORDER_COLLECTION = envelopeEntityName(ProductOrder);
export const GROUP_COLLECTION = envelopeEntityName(CheckoutGroup);
export const RETURN_COLLECTION = envelopeEntityName(ProductReturn);

/**
 * Removes `member` from the record each matching command claim remembered for
 * a redelivery, so personal data leaves the store and not only the record. The
 * replay is the record as the command wrote it, and a serialized record
 * carries its number rather than its id. Rewritten whole rather than `$unset`
 * on a dotted path, one claim at a time, inside the caller's unit.
 */
const forgetRemembered = async (
  db: Db,
  session: ClientSession,
  claim: Readonly<Record<string, string>>,
  member: string,
) => {
  const inbox = db.collection(COMMAND_INBOX_COLLECTION);
  const remembered = await inbox
    .find(claim, { projection: { _id: 0, commandId: 1, replay: 1 }, session })
    .toArray();
  for (const { commandId, replay } of remembered) {
    const { record, ...rest } = replay as { record: Record<string, unknown> };
    const kept = Object.fromEntries(
      Object.entries(record).filter(([key]) => key !== member),
    );
    await inbox.updateOne(
      { commandId },
      { $set: { replay: { ...rest, record: kept } } },
      { session },
    );
  }
};

/** How many ended receipts one retention pass takes; the next takes the rest. */
const BATCH = 100;

/** The statuses a group's contact waits for every order to reach. */
const CLOSED_STATUSES: readonly OrderStatus[] = [
  'fulfilled',
  'partially-returned',
  'returned',
  'cancelled',
];

/** The members of a serialized order an event's audience is read from. */
type SerializedOrder = Record<string, unknown> & {
  readonly buyerId?: string;
  readonly vendorId?: string;
};

const WITHOUT_ID = { projection: { _id: 0 } } as const;

/** How many receipts an order holds, kept beside them for the cap's write. */
const EVIDENCE_COUNT = 'paymentEvidenceCount';

/** A receipt's record as stored: its members, dates as dates. */
const evidenceDocument = (evidence: PaymentEvidence) => ({
  id: evidence.id,
  objectKey: evidence.objectKey,
  contentType: evidence.contentType,
  byteSize: evidence.byteSize,
  sha256: evidence.sha256,
  attachedBy: evidence.attachedBy,
  attachedAt: evidence.attachedAt,
});

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/** The unique index an order or a group number is held to (ADR 0076 §5). */
const NUMBER_INDEX = 'number_1';

/** A number another record already holds: the write redraws and runs again. */
class NumberTaken {
  readonly _tag = 'NumberTaken';
}

/**
 * How many numbers a write draws before it gives up. At 32⁸ a second collision
 * in a row is already a sign the index or the drawer is wrong, not bad luck.
 */
const MAX_DRAWS = 5;

/**
 * A duplicate key on the number index, read from `keyPattern` where the
 * server gives one and from the message's `dup key: { number: … }` otherwise —
 * a duplicate on anything else (an `id`) is a fault, never a redraw.
 */
const isNumberTaken = (error: unknown) => {
  const fault = error as {
    readonly code?: unknown;
    readonly keyPattern?: Record<string, unknown>;
    readonly message?: unknown;
  } | null;
  if (fault?.code !== 11000) return false;
  if (fault.keyPattern !== undefined)
    return fault.keyPattern['number'] !== undefined;
  return /dup key: \{\s*"?number"?\s*:/.test(String(fault.message));
};

/** An insert whose number collision is a redraw rather than a fault. */
const insertNumbered = (insert: () => Promise<unknown>) =>
  Effect.tryPromise({
    try: insert,
    catch: error =>
      isNumberTaken(error) ? new NumberTaken() : mongoUnitFault(error),
  });

/**
 * The indexes every scoped read rides: each read of this store is narrowed by
 * a predicate rather than by a handle, so without them a scope is a collection
 * scan. A vendor's list is a top-level `vendorId` now, and a group's orders are
 * read by `groupId` (ADR 0069).
 */
export const ensureProductOrderIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      const orders = db.collection(ORDER_COLLECTION);
      await orders.createIndex(
        { buyerId: 1, placedAt: -1 },
        { name: 'buyerId_1_placedAt_-1' },
      );
      await orders.createIndex(
        { vendorId: 1, placedAt: -1 },
        { name: 'vendorId_1_placedAt_-1' },
      );
      await orders.createIndex({ groupId: 1 }, { name: 'groupId_1' });
      // What the payment-expiry sweep walks: the orders still waiting, by
      // when they stop (ADR 0081 §4).
      await orders.createIndex(
        { status: 1, paymentDueAt: 1 },
        { name: 'status_1_paymentDueAt_1' },
      );
      await orders.createIndex(
        { number: 1 },
        { name: NUMBER_INDEX, unique: true },
      );
      // What the fiscal sweep walks: orders by status, those not yet
      // certified (or not yet voided) first (ADR 0078 §6, #668).
      await orders.createIndex(
        { status: 1, fiscalAuthorization: 1, fiscalAttemptAt: 1 },
        { name: 'status_1_fiscalAuthorization_1_fiscalAttemptAt_1' },
      );
      // One return per id — what makes a claim happen once, whatever races
      // it — found by its order, and walked by the credit-note sweep.
      const returns = db.collection(RETURN_COLLECTION);
      await returns.createIndex({ id: 1 }, { name: 'id_1', unique: true });
      await returns.createIndex(
        { orderId: 1, recordedAt: -1 },
        { name: 'orderId_1_recordedAt_-1' },
      );
      await returns.createIndex(
        { vendorId: 1, recordedAt: -1 },
        { name: 'vendorId_1_recordedAt_-1' },
      );
      await returns.createIndex(
        { status: 1, fiscalAuthorization: 1, fiscalAttemptAt: 1 },
        { name: 'status_1_fiscalAuthorization_1_fiscalAttemptAt_1' },
      );
      const groups = db.collection(GROUP_COLLECTION);
      await groups.createIndex(
        { buyerId: 1, placedAt: -1 },
        { name: 'buyerId_1_placedAt_-1' },
      );
      await groups.createIndex(
        { number: 1 },
        { name: NUMBER_INDEX, unique: true },
      );
      // A redemption finds its group by the link's digest alone; only groups
      // holding a live link carry one.
      await groups.createIndex(
        { accessDigest: 1 },
        { name: 'accessDigest_1', sparse: true },
      );
    },
    catch: storeUnavailable,
  });

/** An order did not move: its status was not one the transition leaves. */
class NotMoved {
  readonly _tag = 'NotMoved';
}

/** Why a return claim wrote nothing, decided inside its unit. */
class ClaimRefused {
  readonly _tag = 'ClaimRefused';
  constructor(readonly claim: ReturnClaim) {}
}

/** How many times a release or a settle re-reads lines another return moved. */
const LINE_ATTEMPTS = 5;

/** Another return rewrote the order's lines between the read and the write. */
class LinesMoved {
  readonly _tag = 'LinesMoved';
}

/** A return already written under this id: a redelivered claim. */
class ReturnTaken {
  readonly _tag = 'ReturnTaken';
}

/**
 * The `order` store over one named database: its vendor orders and the
 * checkout groups they were placed in. Every transition is a conditional write
 * on the statuses it is legal from; placing, and every move that ends an order
 * cancelled, announce themselves in the same unit, and drain the moment it
 * commits.
 */
export const MongoProductOrderStoreLayer = Layer.effect(
  ProductOrderStoreTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    const bus = yield* EventBusTag;
    const maxAttempts = yield* OutboxMaxAttempts;
    const source = yield* EventSourceTag;
    const orders = db.collection(ORDER_COLLECTION);
    const returns = db.collection(RETURN_COLLECTION);

    yield* ensureProductOrderIndexes(db);

    const afterCommit = drainOutboxNow(db).pipe(
      Effect.provideService(EventBusTag, bus),
      Effect.provideService(OutboxMaxAttempts, maxAttempts),
    );

    const revive = (document: unknown) =>
      deserializeSingleEntity(ProductOrder, document).pipe(
        Effect.mapError(storeUnavailable),
      );

    const reviveOrNone = (document: unknown) =>
      document === null || document === undefined
        ? Effect.succeed(undefined)
        : revive(document);

    const reviveReturn = (document: unknown) =>
      deserializeSingleEntity(ProductReturn, document).pipe(
        Effect.mapError(storeUnavailable),
        Effect.map(read => read as ProductReturn),
      );

    const returnOrNone = (document: unknown) =>
      document === null || document === undefined
        ? Effect.succeed(undefined)
        : reviveReturn(document);

    const getReturn = (returnId: string) =>
      Effect.tryPromise({
        try: () => returns.findOne({ id: returnId }, WITHOUT_ID),
        catch: storeUnavailable,
      }).pipe(Effect.flatMap(returnOrNone));

    /**
     * Run a unit again while it lost its order's lines to another return:
     * a release or a settle has to land, and the next read sees the winner.
     */
    const untilLinesHeld = <A extends { readonly _tag: string }, E, R>(
      attempt: Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        let outcome = yield* attempt;
        for (
          let tries = 1;
          tries < LINE_ATTEMPTS &&
          outcome._tag === 'aborted' &&
          Predicate.isTagged(
            (outcome as unknown as { reason: unknown }).reason,
            'LinesMoved',
          );
          tries += 1
        )
          outcome = yield* attempt;
        return outcome;
      });

    /**
     * A stored order's lines with each of a return's lines moved, as plain
     * documents — written back whole, under the order's `returnRevision`.
     */
    const movedItems = (
      stored: SerializedOrder,
      productReturn: ProductReturn,
      moves: readonly ['returnedQuantity' | 'returningQuantity', 1 | -1][],
    ) =>
      (stored['items'] as Record<string, number>[]).map((item, index) => {
        const line = productReturn.lines.find(each => each.itemIndex === index);
        if (line === undefined) return item;
        const moved = { ...item };
        for (const [field, sign] of moves)
          // A sign, never a price: the held count moves by the line's
          // quantity, up or down.
          moved[field] =
            (moved[field] as number) +
            (sign > 0 ? line.quantity : -line.quantity);
        return moved;
      });

    /**
     * Rewrite a return's lines on its order inside a unit: read the order,
     * move the lines, write them back only while `returnRevision` is still
     * what was read. A write that lost the race to another fails `Moved`.
     */
    const rewriteLines = (
      unit: { readonly db: Db; readonly session: ClientSession },
      productReturn: ProductReturn,
      moves: readonly ['returnedQuantity' | 'returningQuantity', 1 | -1][],
      extra: (
        items: Record<string, number>[],
        stored: SerializedOrder,
      ) => Record<string, unknown> = () => ({}),
    ) =>
      Effect.gen(function* () {
        const ordersIn = unit.db.collection(ORDER_COLLECTION);
        const stored = (yield* Effect.tryPromise({
          try: () =>
            ordersIn.findOne(
              { id: productReturn.orderId },
              { ...WITHOUT_ID, session: unit.session },
            ),
          catch: mongoUnitFault,
        })) as SerializedOrder | null;
        if (stored === null) return yield* Effect.fail(new NotMoved());
        const items = movedItems(stored, productReturn, moves);
        const revision = stored['returnRevision'] as number;
        const written = yield* Effect.tryPromise({
          try: () =>
            ordersIn.findOneAndUpdate(
              { id: productReturn.orderId, returnRevision: revision },
              {
                $set: { items, ...extra(items, stored) },
                $inc: { returnRevision: 1 },
              },
              { returnDocument: 'after', ...WITHOUT_ID, session: unit.session },
            ),
          catch: mongoUnitFault,
        });
        if (written === null) return yield* Effect.fail(new LinesMoved());
        return written as SerializedOrder;
      });

    // A vendor order's announced lifecycle is linear — placed, its payment
    // confirmed when a seller confirms one, then possibly cancelled — so each
    // event is a fixed version of its order, and a cancellation outranks a
    // confirmation whether or not one came first.
    // A parcel leaves, then arrives or comes back refused, so dispatch ranks
    // above a confirmation and a cancellation above both. Delivered and
    // cancelled never follow each other.
    // An adjustment is applied while the order waits for its payment, so it
    // ranks between placing and confirming (ADR 0092 §4); one applies per
    // order, so its version is fixed like the rest.
    type OrderEventName =
      | typeof ORDER_PLACED
      | typeof ORDER_ADJUSTED
      | typeof ORDER_PAYMENT_CONFIRMED
      | typeof ORDER_DISPATCHED
      | typeof ORDER_FULFILLED
      | typeof ORDER_CANCELLED;
    /** A return's event outranks every lifecycle event, and each return the last. */
    const RETURNED_VERSION = 10;
    const VERSION: Record<OrderEventName, number> = {
      [ORDER_PLACED]: 1,
      [ORDER_ADJUSTED]: 2,
      [ORDER_PAYMENT_CONFIRMED]: 3,
      [ORDER_DISPATCHED]: 4,
      [ORDER_FULFILLED]: 5,
      [ORDER_CANCELLED]: 6,
    };
    const event = (
      name: OrderEventName,
      id: string,
      data: SerializedOrder,
      receiptDigest?: string,
    ): OutboxEvent => ({
      name,
      id: `${id}:${name.split('.')[1] as string}`,
      source,
      at: new Date().toISOString(),
      correlationId: id,
      aggregate: { type: 'product-order', id },
      version: VERSION[name],
      audience: orderAudience(data, receiptDigest),
      // Built member by member, never the stored document: the buyer's fiscal
      // identity is on the record and must reach no subscriber (ADR 0078 §2).
      data: orderEventDataOf(data),
    });

    /** `from → to` on one order, inside a unit's session. */
    const shift = (
      session: ClientSession,
      handle: Db,
      orderId: string,
      from: readonly string[],
      set: Record<string, unknown>,
      where: Record<string, unknown> = {},
    ) =>
      Effect.tryPromise({
        try: () =>
          handle
            .collection(ORDER_COLLECTION)
            .findOneAndUpdate(
              { id: orderId, status: { $in: [...from] }, ...where },
              { $set: set },
              { returnDocument: 'after', ...WITHOUT_ID, session },
            ),
        catch: mongoUnitFault,
      });

    const claimFor = (commandId: string | undefined) =>
      commandId === undefined
        ? {}
        : { claim: { kind: 'command' as const, commandId } };

    /** An order as it stands, for a command that already ran. */
    const current = (orderId: string) =>
      Effect.tryPromise({
        try: () => orders.findOne({ id: orderId }, WITHOUT_ID),
        catch: storeUnavailable,
      }).pipe(Effect.flatMap(reviveOrNone));

    /** One placing, under the number the order holds now. */
    const placeOnce = (order: ProductOrder, commandId: string | undefined) =>
      Effect.gen(function* () {
        const orderId = String(order.id);
        const document = {
          ...serializeEntity(ProductOrder, order),
          id: orderId,
        };
        const placed = event(
          ORDER_PLACED,
          orderId,
          serializeEntity(ProductOrder, order),
        );
        const outcome = yield* units.run(
          unit =>
            Effect.gen(function* () {
              const { db: handle, session } = unit.handle;
              // The order joins its group with an atomic `$addToSet`, so the
              // vendors' concurrent writes into one group never lose each
              // other; a group nobody opened refuses the order rather than
              // leaving it orphaned.
              const joined = yield* Effect.tryPromise({
                try: () =>
                  handle
                    .collection(GROUP_COLLECTION)
                    .updateOne(
                      { id: order.groupId },
                      { $addToSet: { orderIds: orderId } },
                      { session },
                    ),
                catch: mongoUnitFault,
              });
              if (joined.matchedCount === 0) {
                return yield* Effect.fail(
                  new NotFound({ entity: 'checkout-group' }),
                );
              }
              yield* insertNumbered(() =>
                handle
                  .collection(ORDER_COLLECTION)
                  .insertOne(document, { session }),
              );
              unit.emit(placed);
            }),
          {
            ...claimFor(commandId),
            replay: () => ({ record: serializeEntity(ProductOrder, order) }),
            afterCommit,
          },
        );
        if (outcome._tag === 'committed') {
          return { _tag: 'placed', order } as OrderPlacement;
        }
        if (outcome._tag === 'aborted') {
          if (outcome.reason instanceof NumberTaken)
            return 'numberTaken' as const;
          return yield* outcome.reason;
        }
        const remembered = yield* units.replay(commandId as string);
        // Every claim this store takes remembers its order; a duplicate with
        // none is a collision, never a replay.
        if (Option.isNone(remembered)) {
          return yield* Effect.fail(storeUnavailable());
        }
        return {
          _tag: 'replayed',
          order: yield* revive(
            (remembered.value as { record: unknown }).record,
          ),
        } as OrderPlacement;
      });

    return {
      get: current,

      forGroup: groupId =>
        Effect.tryPromise({
          try: () => orders.find({ groupId }, WITHOUT_ID).toArray(),
          catch: storeUnavailable,
        }).pipe(
          Effect.flatMap(
            documents =>
              Effect.forEach(documents, revive) as Effect.Effect<
                ProductOrder[],
                Unavailable
              >,
          ),
        ),

      place: (order, commandId) =>
        Effect.gen(function* () {
          if (order.number === '') order.number = drawOrderNumber();
          let draws = 1;
          for (;;) {
            const placing = yield* placeOnce(order, commandId);
            if (placing !== 'numberTaken') return placing;
            if (draws === MAX_DRAWS)
              return yield* Effect.fail(storeUnavailable());
            draws += 1;
            order.number = drawOrderNumber();
          }
        }),

      remove: orderId =>
        Effect.tryPromise({
          try: () => orders.deleteOne({ id: orderId }),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.deletedCount > 0)),

      move: (orderId, transition, commandId, guide) =>
        Effect.gen(function* () {
          const stamp = MOVE_STAMP_OF[transition];
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                // Each status the move is legal from, tried in turn: the write
                // is conditional on it, so a racing writer that moved the order
                // first leaves nothing for this one to match.
                for (const from of statusesBefore(transition)) {
                  const to = orderStatusAfter(from, transition) as string;
                  const moved = yield* shift(session, handle, orderId, [from], {
                    status: to,
                    ...(stamp === undefined ? {} : { [stamp]: new Date() }),
                    ...(transition === 'mark-dispatched' && guide !== undefined
                      ? guide
                      : {}),
                  });
                  if (moved === null) continue;
                  if (to === 'cancelled') {
                    unit.emit(event(ORDER_CANCELLED, orderId, moved));
                  }
                  const announces =
                    to === 'dispatched'
                      ? ORDER_DISPATCHED
                      : to === 'fulfilled'
                        ? ORDER_FULFILLED
                        : undefined;
                  if (announces !== undefined) {
                    // Addressed to the buyer's open receipt too, by the digest
                    // its group holds now: an access link re-keys it, and the
                    // receipt that redeemed it is the one listening.
                    const group = yield* Effect.tryPromise({
                      try: () =>
                        handle.collection(GROUP_COLLECTION).findOne(
                          { id: moved['groupId'] },
                          {
                            projection: { _id: 0, cancelDigest: 1 },
                            session,
                          },
                        ),
                      catch: mongoUnitFault,
                    });
                    const digest = group?.['cancelDigest'];
                    unit.emit(
                      event(
                        announces,
                        orderId,
                        moved,
                        typeof digest === 'string' ? digest : undefined,
                      ),
                    );
                  }
                  return moved;
                }
                return yield* Effect.fail(new NotMoved());
              }),
            { ...claimFor(commandId), afterCommit },
          );
          if (outcome._tag === 'committed') return yield* revive(outcome.value);
          // A repeated command answers the order as it stands.
          if (outcome._tag === 'duplicate') return yield* current(orderId);
          return undefined;
        }),

      claimCancellation: (orderId, commandId) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                // Each status the claim is legal from, tried in turn, so the
                // one it was claimed from is remembered for its release.
                for (const from of statusesBefore('claim-cancel')) {
                  const claimed = yield* shift(
                    session,
                    handle,
                    orderId,
                    [from],
                    {
                      status: 'cancelling',
                      claimedFrom: from,
                    },
                  );
                  if (claimed !== null) return claimed;
                }
                return yield* Effect.fail(new NotMoved());
              }),
            claimFor(commandId),
          );
          if (outcome._tag === 'committed') {
            return {
              _tag: 'claimed',
              order: yield* revive(outcome.value),
            } as CancellationClaim;
          }
          return (
            outcome._tag === 'duplicate'
              ? { _tag: 'replayed' }
              : { _tag: 'notClaimable' }
          ) as CancellationClaim;
        }),

      releaseCancellation: orderId =>
        Effect.gen(function* () {
          for (const back of statusesBefore('claim-cancel')) {
            const released = yield* Effect.tryPromise({
              try: () =>
                orders.updateOne(
                  { id: orderId, status: 'cancelling', claimedFrom: back },
                  { $set: { status: back }, $unset: { claimedFrom: '' } },
                ),
              catch: storeUnavailable,
            });
            if (released.modifiedCount > 0) return true;
          }
          return false;
        }),

      settleCancellation: (orderId, commandId) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.flatMap(
                shift(
                  unit.handle.session,
                  unit.handle.db,
                  orderId,
                  ['cancelling'],
                  { status: 'cancelled' },
                ),
                updated => {
                  if (updated === null) return Effect.fail(new NotMoved());
                  unit.emit(event(ORDER_CANCELLED, orderId, updated));
                  return Effect.succeed(updated);
                },
              ),
            { ...claimFor(commandId), afterCommit },
          );
          return outcome._tag === 'committed'
            ? yield* revive(outcome.value)
            : undefined;
        }),

      awaitPayment: (orderId, paymentDueAt, commandId) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.flatMap(
                shift(
                  unit.handle.session,
                  unit.handle.db,
                  orderId,
                  statusesBefore('await-payment'),
                  { status: 'awaiting-payment', paymentDueAt },
                ),
                moved =>
                  moved === null
                    ? Effect.fail(new NotMoved())
                    : Effect.succeed(moved),
              ),
            claimFor(commandId),
          );
          if (outcome._tag === 'committed') return yield* revive(outcome.value);
          if (outcome._tag === 'duplicate') return yield* current(orderId);
          return undefined;
        }),

      // One conditional write on `awaiting-payment`, and its announcement in
      // the same unit: of a confirmation and an expiry racing on one order,
      // exactly one matches (ADR 0081 §4).
      confirmPayment: (orderId, confirmation) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.flatMap(
                shift(
                  unit.handle.session,
                  unit.handle.db,
                  orderId,
                  statusesBefore('confirm-payment'),
                  {
                    status: 'paid',
                    paidAt: confirmation.confirmedAt,
                    paymentReference: confirmation.reference,
                    paymentConfirmedBy: confirmation.confirmedBy,
                    paymentConfirmedAt: confirmation.confirmedAt,
                  },
                  // Held back while an adjustment waits or runs (ADR 0092 §3).
                  { adjustmentStatus: { $nin: [...PENDING_ADJUSTMENT] } },
                ),
                moved => {
                  if (moved === null) return Effect.fail(new NotMoved());
                  unit.emit(event(ORDER_PAYMENT_CONFIRMED, orderId, moved));
                  return Effect.succeed(moved);
                },
              ),
            { afterCommit },
          );
          return outcome._tag === 'committed'
            ? yield* revive(outcome.value)
            : undefined;
        }),

      endAwaitingPayment: (orderId, cause, now) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.flatMap(
                Effect.tryPromise({
                  try: () =>
                    unit.handle.db
                      .collection(ORDER_COLLECTION)
                      .findOneAndUpdate(
                        {
                          id: orderId,
                          status: {
                            $in: [...statusesBefore('end-awaiting-payment')],
                          },
                          ...(cause === 'payment-expired'
                            ? { paymentDueAt: { $lt: now } }
                            : {}),
                        },
                        { $set: { status: 'cancelled', cancelCause: cause } },
                        {
                          returnDocument: 'after',
                          ...WITHOUT_ID,
                          session: unit.handle.session,
                        },
                      ),
                  catch: mongoUnitFault,
                }),
                moved => {
                  if (moved === null) return Effect.fail(new NotMoved());
                  unit.emit(event(ORDER_CANCELLED, orderId, moved));
                  return Effect.succeed(moved);
                },
              ),
            { afterCommit },
          );
          return outcome._tag === 'committed'
            ? yield* revive(outcome.value)
            : undefined;
        }),

      overduePayments: now =>
        Effect.tryPromise({
          try: () =>
            orders
              .find(
                { status: 'awaiting-payment', paymentDueAt: { $lt: now } },
                { projection: { _id: 0, id: 1 } },
              )
              .limit(BATCH)
              .toArray(),
          catch: storeUnavailable,
        }).pipe(Effect.map(rows => rows.map(row => String(row['id'])))),

      // ADR 0081 §6. The count rides in a counter of its own: a filter on the
      // array's length is an `$expr` this store keeps out of its writes, and
      // the counter makes the cap one more condition on the same write.
      appendEvidence: (orderId, evidence, maxCount) =>
        Effect.tryPromise({
          try: () =>
            orders.findOneAndUpdate(
              {
                id: orderId,
                status: 'awaiting-payment',
                $or: [
                  { [EVIDENCE_COUNT]: { $exists: false } },
                  { [EVIDENCE_COUNT]: { $lt: maxCount } },
                ],
              },
              {
                $push: { paymentEvidence: evidenceDocument(evidence) },
                $inc: { [EVIDENCE_COUNT]: 1 },
              } as never,
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.flatMap(reviveOrNone)),

      // ADR 0081 §9. Only closed orders reach here — the group sweep checked
      // — so nothing appends while the array is rewritten.
      redactEvidence: (groupId, now) =>
        Effect.gen(function* () {
          const held = yield* Effect.tryPromise({
            try: () =>
              orders
                .find(
                  {
                    groupId,
                    'paymentEvidence.objectKey': { $exists: true },
                  },
                  { projection: { _id: 0, id: 1, paymentEvidence: 1 } },
                )
                .toArray(),
            catch: storeUnavailable,
          });
          const removed: string[] = [];
          for (const row of held as unknown as ReadonlyArray<{
            id: string;
            paymentEvidence: ReadonlyArray<Record<string, unknown>>;
          }>) {
            const next = row.paymentEvidence.map(entry => {
              if (typeof entry['objectKey'] !== 'string') return entry;
              removed.push(entry['objectKey']);
              const { objectKey: _gone, ...kept } = entry;
              return { ...kept, redactedAt: now };
            });
            yield* Effect.tryPromise({
              try: () =>
                orders.updateOne(
                  { id: row.id },
                  { $set: { paymentEvidence: next } },
                ),
              catch: storeUnavailable,
            });
          }
          return removed;
        }),

      referencedEvidence: keys =>
        Effect.tryPromise({
          try: () =>
            orders
              .find(
                { 'paymentEvidence.objectKey': { $in: [...keys] } },
                { projection: { _id: 0, paymentEvidence: 1 } },
              )
              .toArray(),
          catch: storeUnavailable,
        }).pipe(
          Effect.map(rows => {
            const wanted = new Set(keys);
            return new Set(
              rows
                .flatMap(
                  row =>
                    row['paymentEvidence'] as ReadonlyArray<{
                      objectKey?: string;
                    }>,
                )
                .map(entry => entry.objectKey)
                .filter((key): key is string => wanted.has(String(key))),
            );
          }),
        ),

      setPaymentLink: (orderId, link) =>
        Effect.tryPromise({
          try: () =>
            orders.findOneAndUpdate(
              { id: orderId, status: 'awaiting-payment' },
              {
                $set: {
                  paymentLinkUrl: link.url,
                  paymentLinkProviderKey: link.providerKey,
                  paymentLinkProviderName: link.providerName,
                  paymentLinkSetBy: link.setBy,
                  paymentLinkSetAt: link.setAt,
                },
              },
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.flatMap(reviveOrNone)),

      // One conditional write: a proposal replaces one nobody answered, and
      // never one running or applied (ADR 0092 §2–§3).
      proposeAdjustment: (orderId, proposal) =>
        Effect.tryPromise({
          try: () =>
            orders.findOneAndUpdate(
              {
                id: orderId,
                status: 'awaiting-payment',
                $or: [
                  { adjustmentStatus: { $exists: false } },
                  { adjustmentStatus: { $in: [...REPLACEABLE_ADJUSTMENT] } },
                ],
              },
              {
                $set: {
                  adjustmentId: proposal.id,
                  adjustmentStatus: 'proposed',
                  adjustmentLines: proposal.lines.map(line => ({
                    itemIndex: line.itemIndex,
                    previousQuantity: line.previousQuantity,
                    quantity: line.quantity,
                    lineTotal: line.lineTotal,
                  })),
                  adjustmentTotal: proposal.totalAmount,
                  adjustmentProposedBy: proposal.proposedBy,
                  adjustmentProposedAt: proposal.proposedAt,
                },
                $unset: { adjustmentDecidedAt: '' },
              },
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.flatMap(reviveOrNone)),

      // Conditional on the adjustment named and the status it leaves; a move
      // already made answers the order as it stands.
      moveAdjustment: (orderId, move) =>
        Effect.gen(function* () {
          const moved = yield* Effect.tryPromise({
            try: () =>
              orders.findOneAndUpdate(
                {
                  id: orderId,
                  adjustmentId: move.adjustmentId,
                  adjustmentStatus: move.from,
                },
                {
                  $set: {
                    adjustmentStatus: move.to,
                    adjustmentDecidedAt: move.at,
                  },
                },
                { returnDocument: 'after', ...WITHOUT_ID },
              ),
            catch: storeUnavailable,
          });
          if (moved !== null) return yield* revive(moved);
          const order = yield* current(orderId);
          return order?.adjustmentId === move.adjustmentId &&
            order.adjustmentStatus === move.to
            ? order
            : undefined;
        }),

      // The lines, the document and the group's totals in one unit, matched on
      // the revision the adjustment was priced on (ADR 0092 §4). The group's
      // total moves by the order's difference inside the same transaction, so
      // a concurrent write to the group aborts one of the two.
      applyAdjustment: (orderId, application) =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                const ordersIn = handle.collection(ORDER_COLLECTION);
                const where = {
                  id: orderId,
                  status: 'awaiting-payment',
                  adjustmentId: application.adjustmentId,
                  adjustmentStatus: 'accepted',
                  linesRevision: application.linesRevision,
                };
                const stored = (yield* Effect.tryPromise({
                  try: () =>
                    ordersIn.findOne(where, { ...WITHOUT_ID, session }),
                  catch: mongoUnitFault,
                })) as SerializedOrder | null;
                if (stored === null) return yield* Effect.fail(new NotMoved());
                const byIndex = new Map(
                  application.lines.map(line => [line.itemIndex, line]),
                );
                const items = (
                  stored['items'] as Record<string, unknown>[]
                ).map((item, index) => {
                  const line = byIndex.get(index);
                  return line === undefined
                    ? item
                    : {
                        ...item,
                        quantity: line.quantity,
                        lineTotal: line.lineTotal,
                        taxableBase: line.taxableBase,
                        taxAmount: line.taxAmount,
                        taxRate: line.taxRate,
                      };
                });
                // Matched on the very filter just read inside this
                // transaction: a writer racing it aborts the unit instead.
                const written = (yield* Effect.tryPromise({
                  try: () =>
                    ordersIn.findOneAndUpdate(
                      where,
                      {
                        $set: {
                          items,
                          netAmount: application.netAmount,
                          taxAmount: application.taxAmount,
                          totalAmount: application.totalAmount,
                          adjustmentStatus: 'applied',
                        },
                        $inc: { linesRevision: 1 },
                      },
                      { returnDocument: 'after', ...WITHOUT_ID, session },
                    ),
                  catch: mongoUnitFault,
                })) as SerializedOrder;
                const groupsIn = handle.collection(GROUP_COLLECTION);
                const group = (yield* Effect.tryPromise({
                  try: () =>
                    groupsIn.findOne(
                      { id: written['groupId'] },
                      { ...WITHOUT_ID, session },
                    ),
                  catch: mongoUnitFault,
                })) as Record<string, unknown>;
                const delta =
                  application.totalAmount - (stored['totalAmount'] as number);
                yield* Effect.tryPromise({
                  try: () =>
                    groupsIn.updateOne(
                      { id: written['groupId'] },
                      {
                        $set: {
                          totals: (
                            group['totals'] as Record<string, unknown>[]
                          ).map(total =>
                            total['currency'] === written['currency']
                              ? {
                                  ...total,
                                  amount: (total['amount'] as number) + delta,
                                }
                              : total,
                          ),
                        },
                      },
                      { session },
                    ),
                  catch: mongoUnitFault,
                });
                const digest = group['cancelDigest'];
                unit.emit(
                  event(
                    ORDER_ADJUSTED,
                    orderId,
                    written,
                    typeof digest === 'string' ? digest : undefined,
                  ),
                );
                return written;
              }),
            { afterCommit },
          );
          if (outcome._tag === 'committed') return yield* revive(outcome.value);
          // Applied already by a redelivery: answered as it stands.
          const order = yield* current(orderId);
          return order?.adjustmentId === application.adjustmentId &&
            order.adjustmentStatus === 'applied'
            ? order
            : undefined;
        }),

      claimReturn: (productReturn, commandId) =>
        Effect.gen(function* () {
          const returnId = String(productReturn.id);
          const earlier = yield* getReturn(returnId);
          if (earlier !== undefined)
            return {
              _tag: 'replayed',
              productReturn: earlier,
            } as ReturnClaim;
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                const ordersIn = handle.collection(ORDER_COLLECTION);
                const stored = yield* Effect.tryPromise({
                  try: () =>
                    ordersIn.findOne(
                      { id: productReturn.orderId },
                      { ...WITHOUT_ID, session },
                    ),
                  catch: mongoUnitFault,
                });
                if (stored === null)
                  return yield* Effect.fail(
                    new ClaimRefused({ _tag: 'notFound' }),
                  );
                const order = (yield* revive(stored).pipe(
                  Effect.mapError(mongoUnitFault),
                )) as ProductOrder;
                if (
                  !(RETURNABLE_STATUSES as readonly string[]).includes(
                    order.status,
                  )
                )
                  return yield* Effect.fail(
                    new ClaimRefused({
                      _tag: 'notReturnable',
                      standing: order.status,
                    }),
                  );
                // Each line must still hold the `prior` its share was priced
                // against: the conditional write matches the exact counts read
                // inside this unit, so a return racing in between moves first
                // and this one is refused, never priced twice (ADR 0089 §2).
                for (const line of productReturn.lines) {
                  const item = order.items[line.itemIndex];
                  if (
                    item === undefined ||
                    item.returnedQuantity + item.returningQuantity !==
                      line.prior ||
                    line.prior + line.quantity > item.quantity
                  )
                    return yield* Effect.fail(
                      new ClaimRefused({ _tag: 'stale' }),
                    );
                }
                yield* rewriteLines(unit.handle, productReturn, [
                  ['returningQuantity', 1],
                ]).pipe(
                  Effect.mapError(failure =>
                    Predicate.isTagged(failure, 'LinesMoved')
                      ? new ClaimRefused({ _tag: 'stale' })
                      : failure,
                  ),
                );
                const claimed = Object.assign(productReturn, {
                  status: 'pending',
                }) as ProductReturn;
                yield* Effect.tryPromise({
                  try: () =>
                    handle.collection(RETURN_COLLECTION).insertOne(
                      {
                        ...serializeEntity(ProductReturn, claimed),
                        id: returnId,
                      },
                      { session },
                    ),
                  catch: error =>
                    (error as { code?: number }).code === 11000
                      ? new ReturnTaken()
                      : mongoUnitFault(error),
                });
                return claimed;
              }),
            // The command remembers which return it claimed, so a retry that
            // drew a new id still answers the first.
            { ...claimFor(commandId), replay: () => ({ returnId }) },
          );
          if (outcome._tag === 'committed')
            return {
              _tag: 'claimed',
              productReturn: outcome.value,
            } as ReturnClaim;
          if (
            outcome._tag === 'aborted' &&
            Predicate.isTagged(outcome.reason, 'ClaimRefused')
          )
            return (outcome.reason as ClaimRefused).claim;
          // A redelivered claim, by its command or by its id: the return
          // as the first claim wrote it.
          const remembered =
            outcome._tag === 'duplicate'
              ? yield* units.replay(commandId as string)
              : Option.none();
          const first = yield* getReturn(
            Option.match(remembered, {
              onNone: () => returnId,
              onSome: value => (value as { returnId: string }).returnId,
            }),
          );
          if (first === undefined)
            return yield* Effect.fail(storeUnavailable());
          return { _tag: 'replayed', productReturn: first } as ReturnClaim;
        }),

      releaseReturn: returnId =>
        Effect.gen(function* () {
          const outcome = yield* untilLinesHeld(
            units.run(unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                const released = yield* Effect.tryPromise({
                  try: () =>
                    handle
                      .collection(RETURN_COLLECTION)
                      .findOneAndUpdate(
                        { id: returnId, status: 'pending' },
                        { $set: { status: 'released' } },
                        { returnDocument: 'after', ...WITHOUT_ID, session },
                      ),
                  catch: mongoUnitFault,
                });
                if (released === null)
                  return yield* Effect.fail(new NotMoved());
                const productReturn = yield* reviveReturn(released).pipe(
                  Effect.mapError(mongoUnitFault),
                );
                yield* rewriteLines(unit.handle, productReturn, [
                  ['returningQuantity', -1],
                ]);
              }),
            ),
          );
          return outcome._tag === 'committed';
        }),

      settleReturn: (returnId, commandId) =>
        Effect.gen(function* () {
          const outcome = yield* untilLinesHeld(
            units.run(
              unit =>
                Effect.gen(function* () {
                  const { db: handle, session } = unit.handle;
                  const settledAt = new Date();
                  const stored = yield* Effect.tryPromise({
                    try: () =>
                      handle
                        .collection(RETURN_COLLECTION)
                        .findOneAndUpdate(
                          { id: returnId, status: 'pending' },
                          { $set: { status: 'settled', settledAt } },
                          { returnDocument: 'after', ...WITHOUT_ID, session },
                        ),
                    catch: mongoUnitFault,
                  });
                  if (stored === null)
                    return yield* Effect.fail(new NotMoved());
                  const productReturn = yield* reviveReturn(stored).pipe(
                    Effect.mapError(mongoUnitFault),
                  );
                  const moved = yield* rewriteLines(
                    unit.handle,
                    productReturn,
                    [
                      ['returningQuantity', -1],
                      ['returnedQuantity', 1],
                    ],
                    (items, order) => ({
                      status: returnedStatusOf(
                        items as unknown as {
                          readonly quantity: number;
                          readonly returnedQuantity: number;
                        }[],
                      ),
                      returnedAmount:
                        (order['returnedAmount'] as number) +
                        productReturn.amount,
                    }),
                  );
                  const status = moved['status'] as string;
                  // Each settled return of the order a later version, so a
                  // reader keeping the newest never drops one for another.
                  const settledCount = yield* Effect.tryPromise({
                    try: () =>
                      handle
                        .collection(RETURN_COLLECTION)
                        .countDocuments(
                          { orderId: productReturn.orderId, status: 'settled' },
                          { session },
                        ),
                    catch: mongoUnitFault,
                  });
                  const data = { ...moved, status };
                  unit.emit({
                    name: ORDER_RETURNED,
                    id: `${productReturn.orderId}:returned:${returnId}`,
                    source,
                    at: settledAt.toISOString(),
                    correlationId: productReturn.orderId,
                    aggregate: {
                      type: 'product-order',
                      id: productReturn.orderId,
                    },
                    version: RETURNED_VERSION + settledCount,
                    audience: orderAudience(data),
                    data: orderReturnedDataOf(data, {
                      id: returnId,
                      amount: productReturn.amount,
                      taxableBase: productReturn.taxableBase,
                      taxAmount: productReturn.taxAmount,
                      currency: productReturn.currency,
                      lines: productReturn.lines,
                    }),
                  });
                  return productReturn;
                }),
              { ...claimFor(commandId), afterCommit },
            ),
          );
          if (outcome._tag === 'committed') return outcome.value;
          // Settled already — by this command, or the return's last
          // redelivery — answers as it stands; anything else was never
          // claimed or was released.
          const standing = yield* getReturn(returnId);
          return standing?.status === 'settled' ? standing : undefined;
        }),

      getReturn,

      claimReturnFiscalAttempt: (returnId, now, retryBefore) =>
        Effect.tryPromise({
          try: () =>
            returns.findOneAndUpdate(
              {
                id: returnId,
                status: 'settled',
                fiscalAuthorization: { $exists: false },
                $or: [
                  { fiscalAttemptAt: { $exists: false } },
                  { fiscalAttemptAt: { $lt: retryBefore } },
                ],
              },
              { $set: { fiscalAttemptAt: now } },
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.flatMap(returnOrNone)),

      recordCreditNote: (returnId, document) =>
        Effect.tryPromise({
          try: () =>
            returns.updateOne(
              {
                id: returnId,
                status: 'settled',
                fiscalAuthorization: { $exists: false },
              },
              {
                $set: {
                  fiscalDocumentType: document.type,
                  fiscalAuthorization: document.authorization,
                  fiscalSeries: document.series,
                  fiscalNumber: document.number,
                  fiscalCertifiedAt: document.certifiedAt,
                },
                $unset: { fiscalAttemptAt: '', fiscalFailure: '' },
              },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.modifiedCount === 1)),

      recordReturnFiscalFailure: (returnId, reason) =>
        Effect.tryPromise({
          try: () =>
            returns.updateOne(
              { id: returnId },
              { $set: { fiscalFailure: reason } },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.matchedCount === 1)),

      fiscalDue: retryBefore => {
        const free = {
          $or: [
            { fiscalAttemptAt: { $exists: false } },
            { fiscalAttemptAt: { $lt: retryBefore } },
          ],
        };
        const ids = (
          filter: Record<string, unknown>,
          collection: typeof orders = orders,
        ) =>
          Effect.tryPromise({
            try: () =>
              collection
                .find(
                  { $and: [filter, free] },
                  { projection: { _id: 0, id: 1 } },
                )
                .limit(BATCH)
                .toArray(),
            catch: storeUnavailable,
          }).pipe(Effect.map(rows => rows.map(row => String(row['id']))));
        return Effect.all({
          certify: ids({
            status: { $in: [...FISCAL_DUE_STATUSES] },
            fiscalAuthorization: { $exists: false },
          }),
          void: ids({
            status: 'cancelled',
            fiscalAuthorization: { $exists: true },
            fiscalVoidedAt: { $exists: false },
          }),
          credit: ids(
            { status: 'settled', fiscalAuthorization: { $exists: false } },
            returns,
          ),
        });
      },

      claimFiscalAttempt: (orderId, now, retryBefore) =>
        Effect.tryPromise({
          try: () =>
            orders.findOneAndUpdate(
              {
                id: orderId,
                $or: [
                  { fiscalAttemptAt: { $exists: false } },
                  { fiscalAttemptAt: { $lt: retryBefore } },
                ],
              },
              { $set: { fiscalAttemptAt: now } },
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.flatMap(reviveOrNone)),

      recordFiscalDocument: (orderId, document) =>
        Effect.tryPromise({
          try: () =>
            orders.updateOne(
              { id: orderId, fiscalAuthorization: { $exists: false } },
              {
                $set: {
                  fiscalDocumentType: document.type,
                  fiscalAuthorization: document.authorization,
                  fiscalSeries: document.series,
                  fiscalNumber: document.number,
                  fiscalCertifiedAt: document.certifiedAt,
                },
                $unset: { fiscalAttemptAt: '', fiscalFailure: '' },
              },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.modifiedCount === 1)),

      recordFiscalVoid: (orderId, annulment) =>
        Effect.tryPromise({
          try: () =>
            orders.updateOne(
              {
                id: orderId,
                status: 'cancelled',
                fiscalAuthorization: { $exists: true },
                fiscalVoidedAt: { $exists: false },
              },
              {
                $set: {
                  fiscalVoidAuthorization: annulment.authorization,
                  fiscalVoidedAt: annulment.voidedAt,
                },
                $unset: { fiscalAttemptAt: '', fiscalFailure: '' },
              },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.modifiedCount === 1)),

      recordFiscalFailure: (orderId, reason) =>
        Effect.tryPromise({
          try: () =>
            orders.updateOne(
              { id: orderId },
              { $set: { fiscalFailure: reason } },
            ),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.matchedCount === 1)),

      markPaid: (claim, orderId, paidAt) =>
        Effect.map(
          units.run(
            unit =>
              Effect.tryPromise({
                try: () =>
                  unit.handle.db
                    .collection(ORDER_COLLECTION)
                    .updateOne(
                      { id: orderId, status: 'pending' },
                      { $set: { status: 'paid', paidAt } },
                      { session: unit.handle.session },
                    ),
                catch: mongoUnitFault,
              }),
            { claim: { kind: 'event', ...claim } },
          ),
          outcome => (outcome._tag === 'duplicate' ? 'duplicate' : 'claimed'),
        ),
    };
  }),
);

/**
 * The `order` store's checkout groups. Opened under the flow's id, claimed on
 * the command that opened it, and deleted only as the checkout's compensation.
 */
export const MongoCheckoutGroupStoreLayer = Layer.effect(
  CheckoutGroupStoreTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    const groups = db.collection(GROUP_COLLECTION);

    const revive = (document: unknown) =>
      deserializeSingleEntity(CheckoutGroup, document).pipe(
        Effect.mapError(storeUnavailable),
      );

    /** One opening, under the number the group holds now. */
    const openOnce = (group: CheckoutGroup, commandId: string | undefined) =>
      Effect.gen(function* () {
        const document = {
          ...serializeEntity(CheckoutGroup, group),
          id: group.id,
        };
        const outcome = yield* units.run(
          unit =>
            insertNumbered(() =>
              unit.handle.db
                .collection(GROUP_COLLECTION)
                .insertOne(document, { session: unit.handle.session }),
            ),
          {
            ...(commandId === undefined
              ? {}
              : { claim: { kind: 'command' as const, commandId } }),
            replay: () => ({ record: serializeEntity(CheckoutGroup, group) }),
          },
        );
        if (outcome._tag === 'committed') {
          return { _tag: 'opened', group } as GroupOpening;
        }
        if (outcome._tag === 'aborted') return 'numberTaken' as const;
        const remembered = yield* units.replay(commandId as string);
        if (Option.isNone(remembered)) {
          return yield* Effect.fail(storeUnavailable());
        }
        return {
          _tag: 'replayed',
          group: yield* revive(
            (remembered.value as { record: unknown }).record,
          ),
        } as GroupOpening;
      });

    const get = (groupId: string) =>
      Effect.tryPromise({
        try: () => groups.findOne({ id: groupId }, WITHOUT_ID),
        catch: storeUnavailable,
      }).pipe(
        Effect.flatMap(document =>
          document === null ? Effect.succeed(undefined) : revive(document),
        ),
      );

    return {
      get,

      open: (group, commandId) =>
        Effect.gen(function* () {
          if (group.number === '') group.number = drawOrderNumber();
          let draws = 1;
          for (;;) {
            const opening = yield* openOnce(group, commandId);
            if (opening !== 'numberTaken') return opening;
            if (draws === MAX_DRAWS)
              return yield* Effect.fail(storeUnavailable());
            draws += 1;
            group.number = drawOrderNumber();
          }
        }),

      remove: groupId =>
        Effect.tryPromise({
          try: () => groups.deleteOne({ id: groupId }),
          catch: storeUnavailable,
        }).pipe(Effect.map(result => result.deletedCount > 0)),

      // One conditional write: two racing lookups mail once. A `Date`, never
      // its ISO string — the stamps are stored as dates, and Mongo never
      // orders a string against one.
      issueAccess: (groupId, grant, notSentSince) =>
        Effect.tryPromise({
          try: () =>
            groups.findOneAndUpdate(
              {
                id: groupId,
                ...(notSentSince === undefined
                  ? {}
                  : {
                      $or: [
                        { accessSentAt: null },
                        { accessSentAt: { $lt: notSentSince } },
                      ],
                    }),
              },
              {
                $set: {
                  accessDigest: grant.digest,
                  accessExpiresAt: grant.expiresAt,
                  // A link handed to a signed-in buyer was not mailed: the
                  // last mailing's stamp, and find-my-order's interval, stay.
                  ...(grant.sentAt === undefined
                    ? {}
                    : { accessSentAt: grant.sentAt }),
                },
              },
              { returnDocument: 'after', ...WITHOUT_ID },
            ),
          catch: storeUnavailable,
        }).pipe(
          Effect.flatMap(document =>
            document === null ? Effect.succeed(undefined) : revive(document),
          ),
        ),

      // Exactly one of two racing redemptions matches: the winner clears the
      // digest the loser's filter needs (ADR 0076 §6).
      redeemAccess: (accessDigest, cancelDigest, now) =>
        Effect.tryPromise({
          try: () =>
            groups.findOneAndUpdate(
              { accessDigest, accessExpiresAt: { $gt: now } },
              {
                $set: { cancelDigest },
                $unset: { accessDigest: '', accessExpiresAt: '' },
              },
              { returnDocument: 'after', projection: { _id: 0, id: 1 } },
            ),
          catch: storeUnavailable,
        }).pipe(
          Effect.map(document =>
            document === null ? undefined : String(document['id']),
          ),
        ),

      // A number is the group's own or one of its orders'; both are unique,
      // so at most one of the two reads names a group.
      findByNumber: number =>
        Effect.gen(function* () {
          const [own, order] = yield* Effect.tryPromise({
            try: () =>
              Promise.all([
                groups.findOne({ number }, { projection: { _id: 0, id: 1 } }),
                db
                  .collection(ORDER_COLLECTION)
                  .findOne({ number }, { projection: { _id: 0, groupId: 1 } }),
              ]),
            catch: storeUnavailable,
          });
          const groupId = own?.['id'] ?? order?.['groupId'];
          return groupId === undefined
            ? undefined
            : yield* get(String(groupId));
        }),

      // ADR 0076 §4. Each group in a unit of its own: the contact and the copy
      // its opening command remembered leave together, and one that fails
      // leaves the rest to this pass and itself to the next. A `Date` bound,
      // never its ISO string: the stamps are stored as dates.
      redactEndedReceipts: now =>
        Effect.gen(function* () {
          const ended = yield* Effect.tryPromise({
            try: () =>
              groups
                .find(
                  {
                    receiptEndsAt: { $lt: now },
                    'contact.phone': { $exists: true },
                  },
                  { projection: { _id: 0, id: 1, number: 1 }, limit: BATCH },
                )
                .toArray(),
            catch: storeUnavailable,
          });
          const redacted: string[] = [];
          for (const { id, number } of ended as unknown as ReadonlyArray<{
            id: string;
            number: string;
          }>) {
            const open = yield* Effect.tryPromise({
              try: () =>
                db
                  .collection(ORDER_COLLECTION)
                  .countDocuments(
                    { groupId: id, status: { $nin: CLOSED_STATUSES } },
                    { limit: 1 },
                  ),
              catch: storeUnavailable,
            });
            if (open > 0) continue;
            yield* units.run(unit =>
              Effect.tryPromise({
                try: async () => {
                  const session = unit.handle.session;
                  const written = await unit.handle.db
                    .collection(GROUP_COLLECTION)
                    .updateOne(
                      { id, 'contact.phone': { $exists: true } },
                      { $unset: { contact: '' }, $set: { redactedAt: now } },
                      { session },
                    );
                  await forgetRemembered(
                    unit.handle.db,
                    session,
                    { 'replay.record.number': number },
                    'contact',
                  );
                  return written.modifiedCount;
                },
                catch: mongoUnitFault,
              }),
            );
            // A unit with no claim and no refusal of its own only commits; a
            // store fault fails the effect instead of reaching here.
            // A group a racing pass redacted first is answered by both: its
            // receipts' second redaction finds nothing left to remove.
            redacted.push(id);
          }
          return redacted;
        }),
    };
  }),
);

/** The `order` store's ports over one database. */
export const MongoOrderStoresLayer = Layer.mergeAll(
  MongoProductOrderStoreLayer,
  MongoCheckoutGroupStoreLayer,
  MongoReturnRequestStoreLayer,
  MongoProductRatingStoreLayer,
);
