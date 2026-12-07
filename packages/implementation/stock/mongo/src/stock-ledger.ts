import {
  type TenantDatabaseResolver,
  TenantDatabaseResolverTag,
  type TenantDirectory,
  TenantDirectoryTag,
} from '@entifix/business';
import {
  deserializeSingleEntity,
  type Entity,
  type EntityConstructor,
  envelopeEntityName,
  serializeEntity,
  type StoreFailure,
  Unavailable,
} from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import {
  drainOutboxNow,
  ensureOutboxIndexes,
  isDuplicateKey,
  makeMongoUnitsOfWork,
  type MongoUnit,
  mongoUnitFault,
} from '@entifix/mongo/transactions';
import type { OutboxEvent } from '@entifix/transactions';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import type { SaleUnit } from '@r10c/business-ts-sales-vocabulary';
import {
  driftsOf,
  type ExpirySweep,
  type HoldOutcome,
  inOrganization,
  InsufficientStock,
  type InUnit,
  type Reconciliation,
  Reservation,
  type RestoreOutcome,
  StockItem,
  stockItemChangedEvent,
  StockLedgerTag,
  StockMovement,
  stockMovementRecordedEvent,
  UnitMismatch,
} from '@r10c/business-ts-stock-management';
import { Effect, Layer, Option } from 'effect';
import type { Db } from 'mongodb';

export const STOCK_ITEM_COLLECTION = envelopeEntityName(StockItem);
export const RESERVATION_COLLECTION = envelopeEntityName(Reservation);
export const MOVEMENT_COLLECTION = envelopeEntityName(StockMovement);

/** Holds expired per database per pass, so one pass stays bounded. */
const BATCH = 100;

/**
 * One counter per offering — the unique index the first-movement upsert rides,
 * so two first deliveries for a new offering make one item, not two — and
 * holds by the reference a checkout named them by, which an adjustment's
 * resize finds them by (ADR 0092 §4).
 */
export const ensureStockItemIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      await db
        .collection(STOCK_ITEM_COLLECTION)
        .createIndex({ offeringId: 1 }, { unique: true, name: 'offeringId_1' });
      await db
        .collection(RESERVATION_COLLECTION)
        .createIndex({ reference: 1 }, { name: 'reference_1' });
    },
    catch: () => new Unavailable({ dependency: 'mongo' }),
  });

/** Not enough is free: the conditional take matched nothing. */
class Insufficient {
  readonly _tag = 'Insufficient';
}

/** A hold that no longer takes what a resize read it at. */
class HoldMoved {
  readonly _tag = 'HoldMoved';
}

/**
 * The upsert found an item it did not match: either a sibling created it a
 * moment ago in the same unit, or it was stocked in another. Which of the two
 * is read afterwards, from the item itself.
 */
class FirstCounterRaced {
  readonly _tag = 'FirstCounterRaced';
}

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/** The emit half of a unit: what a counter's change is announced through. */
type Emitting = { readonly emit: (event: OutboxEvent) => void };

/**
 * The `stock` store's ledger, one `stock_<organizationId>` database per call.
 *
 * Every write is one unit of work over the organization's own database:
 * counters move by `$inc`, a hold is a conditional take on what is free, and
 * a movement is appended beside the counter it moved.
 *
 * ⚠️ **Every counter move announces itself in the same unit.** It bumps the
 * item's `version` with the same `$inc` and emits `stock-item.changed` at that
 * version into the database's own outbox, drained the moment the unit commits
 * — so availability can be pushed, and a consumer orders two changes to one
 * item by the version rather than by arrival (ADR 0068).
 */
export const MongoStockLedgerLayer = Layer.effect(
  StockLedgerTag,
  Effect.gen(function* () {
    const client = yield* MongoClientTag;
    const resolver =
      (yield* TenantDatabaseResolverTag) as TenantDatabaseResolver<Db>;
    const directory = (yield* TenantDirectoryTag) as TenantDirectory<Db>;
    const bus = yield* EventBusTag;
    const maxAttempts = yield* OutboxMaxAttempts;
    const source = yield* EventSourceTag;
    const units = makeMongoUnitsOfWork(client);
    const ensured = new Set<string>();

    /** The organization's database, its counter and outbox indexes ensured once. */
    const databaseOf = (organizationId: string) =>
      Effect.gen(function* () {
        const db = yield* resolver.forOrganization(organizationId);
        if (!ensured.has(db.databaseName)) {
          yield* ensureStockItemIndexes(db);
          yield* ensureOutboxIndexes(db);
          ensured.add(db.databaseName);
        }
        return db;
      });

    const drained = (db: Db) =>
      drainOutboxNow(db).pipe(
        Effect.provideService(EventBusTag, bus),
        Effect.provideService(OutboxMaxAttempts, maxAttempts),
      );

    /**
     * Move one item's counters by `inc`, where `filter` still matches, bumping
     * its version and announcing the change in the same unit; `null` when the
     * filter matched nothing.
     */
    const change = (
      unit: MongoUnit,
      emitter: Emitting,
      organizationId: string,
      filter: Record<string, unknown>,
      inc: Record<string, number>,
      upsert: Record<string, unknown> | undefined,
    ) =>
      Effect.tryPromise({
        try: () =>
          unit.db.collection(STOCK_ITEM_COLLECTION).findOneAndUpdate(
            filter,
            {
              // `available` moves in the same update as whichever counter
              // moved, so it is never read-modify-written and never drifts
              // from `onHand - reserved` (ADR 0010, #555).
              $inc: {
                ...inc,
                available: (inc['onHand'] ?? 0) - (inc['reserved'] ?? 0),
                version: 1,
              },
              ...(upsert === undefined ? {} : { $setOnInsert: upsert }),
            },
            {
              upsert: upsert !== undefined,
              returnDocument: 'after',
              projection: { _id: 0 },
              session: unit.session,
            },
          ),
        catch: error =>
          isDuplicateKey(error)
            ? new FirstCounterRaced()
            : mongoUnitFault(error),
      }).pipe(
        Effect.map(item => {
          if (item !== null) {
            emitter.emit(
              stockItemChangedEvent(
                organizationId,
                {
                  id: String(item['id']),
                  offeringId: String(item['offeringId']),
                  unit: item['unit'] as SaleUnit,
                  onHand: Number(item['onHand']),
                  reserved: Number(item['reserved']),
                  available: Number(item['available']),
                  version: Number(item['version']),
                },
                source,
              ),
            );
          }
          return item;
        }),
      );

    const revive = <T extends Entity>(
      entity: EntityConstructor<T>,
      record: unknown,
    ) =>
      Effect.map(
        deserializeSingleEntity(entity, record).pipe(
          Effect.mapError(storeUnavailable),
        ),
        found => found as T,
      );

    /**
     * Move one offering's counters, creating the item on its first movement in
     * that movement's unit. The filter names the unit, so an item stocked in
     * another one is not matched: the upsert then meets the offering's unique
     * index, and {@link commitMovement} tells that from a race.
     */
    const moveCounter = (
      unit: MongoUnit,
      emitter: Emitting,
      organizationId: string,
      movement: InUnit<StockMovement>,
    ) =>
      change(
        unit,
        emitter,
        organizationId,
        { offeringId: movement.offeringId, unit: movement.unit },
        { onHand: movement.quantity },
        {
          id: globalThis.crypto.randomUUID(),
          offeringId: movement.offeringId,
          unit: movement.unit,
          reserved: 0,
        },
      );

    /** The unit an offering is stocked in, or `undefined` before its first movement. */
    const stockedUnit = (db: Db, offeringId: string) =>
      Effect.map(
        Effect.tryPromise({
          try: () =>
            db
              .collection(STOCK_ITEM_COLLECTION)
              .findOne({ offeringId }, { projection: { _id: 0, unit: 1 } }),
          catch: storeUnavailable,
        }),
        found => found?.['unit'] as SaleUnit | undefined,
      );

    /**
     * Refused as a unit mismatch when the offering is stocked in a unit other
     * than `unit`; nothing otherwise.
     */
    const refuseOtherUnit = (
      db: Db,
      offeringId: string,
      unit: SaleUnit,
    ): Effect.Effect<void, UnitMismatch | Unavailable> =>
      Effect.flatMap(stockedUnit(db, offeringId), stocked =>
        stocked === undefined || stocked === unit
          ? Effect.void
          : Effect.fail(new UnitMismatch({ offeringId, unit, stocked })),
      );

    /**
     * A ledger line, announced as `stock-movement.recorded` in the unit that
     * wrote it (ADR 0078 §2): the outbox row commits with the line or not at
     * all, so a module keeping books from stock never misses one nor hears of
     * one that was rolled back.
     */
    const appendMovement = (
      unit: MongoUnit,
      emitter: Emitting,
      organizationId: string,
      movement: InUnit<StockMovement>,
    ) =>
      Effect.tryPromise({
        try: () =>
          unit.db
            .collection(MOVEMENT_COLLECTION)
            .insertOne(
              { ...serializeEntity(StockMovement, movement), id: movement.id },
              { session: unit.session },
            ),
        catch: mongoUnitFault,
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() =>
            emitter.emit(
              stockMovementRecordedEvent(organizationId, movement, source),
            ),
          ),
        ),
      );

    /**
     * A movement and its counter, once more if the item was created under it
     * by a sibling: the second attempt finds the item and simply increments.
     */
    const commitMovement = (
      db: Db,
      organizationId: string,
      movement: InUnit<StockMovement>,
      commandId: string | undefined,
    ) =>
      units
        .forDatabase(db)
        .run(
          unit =>
            Effect.andThen(
              appendMovement(unit.handle, unit, organizationId, movement),
              moveCounter(unit.handle, unit, organizationId, movement),
            ).pipe(Effect.as(movement)),
          {
            ...(commandId === undefined
              ? {}
              : { claim: { kind: 'command' as const, commandId } }),
            replay: () => ({
              record: serializeEntity(StockMovement, movement),
            }),
            afterCommit: drained(db),
          },
        )
        .pipe(
          Effect.flatMap(outcome =>
            outcome._tag === 'aborted'
              ? Effect.fail(outcome.reason)
              : Effect.succeed(outcome),
          ),
          // The offering's item exists and the filter missed it: stocked in
          // another unit, which is refused, or created by a sibling in this
          // one a moment ago, which the second attempt simply increments.
          Effect.tapError(error =>
            error instanceof FirstCounterRaced
              ? refuseOtherUnit(db, movement.offeringId, movement.unit)
              : Effect.void,
          ),
          Effect.retry({
            times: 1,
            while: error => error instanceof FirstCounterRaced,
          }),
          Effect.mapError(error =>
            error instanceof FirstCounterRaced
              ? new Unavailable({ dependency: 'mongo' })
              : error,
          ),
        );

    /** What a duplicate command decided, or a failure when it remembers nothing. */
    const remembered = <T extends Entity>(
      db: Db,
      entity: EntityConstructor<T>,
      commandId: string,
    ) =>
      Effect.flatMap(units.forDatabase(db).replay(commandId), earlier =>
        Option.isNone(earlier)
          ? Effect.fail(new Unavailable({ dependency: 'mongo' }))
          : revive(entity, (earlier.value as { record: unknown }).record),
      );

    const endHold = (
      db: Db,
      organizationId: string,
      reservationId: string,
      to: 'released' | 'converted',
    ) =>
      Effect.gen(function* () {
        const held = (yield* Effect.tryPromise({
          try: () =>
            db.collection(RESERVATION_COLLECTION).findOne(
              { id: reservationId, status: 'held' },
              {
                projection: {
                  _id: 0,
                  id: 1,
                  offeringId: 1,
                  unit: 1,
                  quantity: 1,
                },
              },
            ),
          catch: storeUnavailable,
        })) as {
          offeringId: string;
          unit: SaleUnit;
          quantity: number;
        } | null;
        if (held === null) return 'not-held' as const;

        const outcome = yield* units.forDatabase(db).run(
          unit =>
            Effect.gen(function* () {
              // Conditional on `held` again: a conversion and an expiry racing
              // for one hold resolve to exactly one of the two.
              const moved = yield* Effect.tryPromise({
                try: () =>
                  unit.handle.db
                    .collection(RESERVATION_COLLECTION)
                    .updateOne(
                      { id: reservationId, status: 'held' },
                      { $set: { status: to } },
                      { session: unit.handle.session },
                    ),
                catch: mongoUnitFault,
              });
              if (moved.matchedCount === 0) return 'not-held' as const;

              if (to === 'converted') {
                // A sale leaves the shelf: the ledger says so, and so does the
                // counter, in the one change that also gives the hold back.
                const sale = Object.assign(
                  new StockMovement(held.offeringId, -held.quantity, 'sale'),
                  { unit: held.unit },
                );
                sale.id = globalThis.crypto.randomUUID();
                sale.occurredAt = new Date();
                sale.causeType = 'reservation';
                sale.causeId = reservationId;
                yield* appendMovement(unit.handle, unit, organizationId, sale);
              }
              yield* change(
                unit.handle,
                unit,
                organizationId,
                // A hold was taken only on an item in its own unit.
                { offeringId: held.offeringId, unit: held.unit },
                to === 'converted'
                  ? { reserved: -held.quantity, onHand: -held.quantity }
                  : { reserved: -held.quantity },
                undefined,
              );
              return 'transitioned' as const;
            }),
          { afterCommit: drained(db) },
        );
        // A unit with no claim commits or fails.
        return (outcome as { readonly value: 'transitioned' | 'not-held' })
          .value;
      });

    /** The live hold a caller named: its id, quantity, previous one and item. */
    const heldReservation = (db: Db, reference: string) =>
      Effect.tryPromise({
        try: () =>
          db.collection(RESERVATION_COLLECTION).findOne(
            { reference, status: 'held' },
            {
              projection: {
                _id: 0,
                id: 1,
                offeringId: 1,
                unit: 1,
                quantity: 1,
                previousQuantity: 1,
              },
            },
          ),
        catch: storeUnavailable,
      }) as Effect.Effect<
        {
          id: string;
          offeringId: string;
          unit: SaleUnit;
          quantity: number;
          previousQuantity?: number;
        } | null,
        StoreFailure
      >;

    /** One offering's item as stored, for the hint a refusal carries. */
    const itemOf = (db: Db, offeringId: string) =>
      Effect.tryPromise({
        try: () =>
          db
            .collection(STOCK_ITEM_COLLECTION)
            .findOne({ offeringId }, { projection: { _id: 0, available: 1 } }),
        catch: storeUnavailable,
      });

    /**
     * Move a hold `from → to` inside a unit: the hold on its quantity, then the
     * counter by the difference — a growth only while that much is free. A
     * hold moved since it was read, or a growth with too little free, fails
     * the unit, which writes neither.
     */
    const resizeHold = (
      unit: { readonly handle: MongoUnit } & Emitting,
      organizationId: string,
      held: {
        readonly id: string;
        readonly offeringId: string;
        readonly unit: SaleUnit;
      },
      move: {
        readonly quantity: { readonly from: number; readonly to: number };
        readonly previousQuantity: number | undefined;
      },
    ) =>
      Effect.gen(function* () {
        const { from, to } = move.quantity;
        const moved = yield* Effect.tryPromise({
          try: () =>
            unit.handle.db.collection(RESERVATION_COLLECTION).updateOne(
              { id: held.id, status: 'held', quantity: from },
              move.previousQuantity === undefined
                ? { $set: { quantity: to }, $unset: { previousQuantity: '' } }
                : {
                    $set: {
                      quantity: to,
                      previousQuantity: move.previousQuantity,
                    },
                  },
              { session: unit.handle.session },
            ),
          catch: mongoUnitFault,
        });
        if (moved.matchedCount === 0)
          return yield* Effect.fail(new HoldMoved());
        const growth = to - from;
        const changed = yield* change(
          unit.handle,
          unit,
          organizationId,
          {
            offeringId: held.offeringId,
            unit: held.unit,
            ...(growth > 0
              ? {
                  $expr: {
                    $gte: [{ $subtract: ['$onHand', '$reserved'] }, growth],
                  },
                }
              : {}),
          },
          { reserved: growth },
          undefined,
        );
        if (changed === null) return yield* Effect.fail(new Insufficient());
        return 'resized' as const;
      });

    return {
      take: (organizationId, reservation, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const outcome = yield* units.forDatabase(db).run(
            unit =>
              Effect.gen(function* () {
                const taken = yield* change(
                  unit.handle,
                  unit,
                  organizationId,
                  {
                    offeringId: reservation.offeringId,
                    unit: reservation.unit,
                    $expr: {
                      $gte: [
                        { $subtract: ['$onHand', '$reserved'] },
                        reservation.quantity,
                      ],
                    },
                  },
                  { reserved: reservation.quantity },
                  undefined,
                );
                if (taken === null)
                  return yield* Effect.fail(new Insufficient());
                yield* Effect.tryPromise({
                  try: () =>
                    unit.handle.db.collection(RESERVATION_COLLECTION).insertOne(
                      {
                        ...serializeEntity(Reservation, reservation),
                        id: reservation.id,
                      },
                      { session: unit.handle.session },
                    ),
                  catch: mongoUnitFault,
                });
                return reservation;
              }),
            {
              ...(commandId === undefined
                ? {}
                : { claim: { kind: 'command' as const, commandId } }),
              replay: () => ({
                record: serializeEntity(Reservation, reservation),
              }),
              afterCommit: drained(db),
            },
          );
          if (outcome._tag === 'committed') {
            return { _tag: 'held', reservation } as HoldOutcome;
          }
          if (outcome._tag === 'aborted') {
            // The take matched nothing: an item in another unit, refused as
            // that rather than as too little stock, or too little free.
            yield* refuseOtherUnit(
              db,
              reservation.offeringId,
              reservation.unit,
            );
            // What is free now, read after the refusal: a hint for the caller,
            // which the next hold may already have moved.
            const item = yield* Effect.tryPromise({
              try: () =>
                db
                  .collection(STOCK_ITEM_COLLECTION)
                  .findOne({ offeringId: reservation.offeringId }),
              catch: storeUnavailable,
            });
            return yield* Effect.fail(
              new InsufficientStock({
                offeringId: reservation.offeringId,
                requested: reservation.quantity,
                available: Math.max(
                  0,
                  Number(item?.['onHand'] ?? 0) -
                    Number(item?.['reserved'] ?? 0),
                ),
              }),
            );
          }
          return {
            _tag: 'replayed',
            reservation: yield* remembered(
              db,
              Reservation,
              commandId as string,
            ),
          } as HoldOutcome;
        }),

      end: (organizationId, reservationId, to) =>
        Effect.flatMap(databaseOf(organizationId), db =>
          endHold(db, organizationId, reservationId, to),
        ),

      // The hold's quantity and the item's counter in one unit, each
      // conditional: the hold on still taking `from`, a growth on that much
      // more being free (ADR 0092 §4).
      resize: (organizationId, reference, from, to) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const held = yield* heldReservation(db, reference);
          if (held === null) return 'not-held' as const;
          if (held.quantity === to && held.previousQuantity === from)
            return 'resized' as const;
          if (held.quantity !== from) return 'not-held' as const;
          const outcome = yield* units.forDatabase(db).run(
            unit =>
              resizeHold(unit, organizationId, held, {
                quantity: { from, to },
                previousQuantity: from,
              }),
            { afterCommit: drained(db) },
          );
          if (outcome._tag === 'committed') return outcome.value;
          // Ended or moved since it was read.
          if (outcome._tag === 'aborted' && outcome.reason instanceof HoldMoved)
            return 'not-held' as const;
          // The growth found too little free: what is free now is a hint.
          const item = yield* itemOf(db, held.offeringId);
          return yield* new InsufficientStock({
            offeringId: held.offeringId,
            requested: to - from,
            // The hold was taken on this item, so it is there.
            available: Number((item as Record<string, unknown>)['available']),
          });
        }),

      unresize: (organizationId, reference) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const held = yield* heldReservation(db, reference);
          const previous = held?.previousQuantity;
          if (held === null || previous === undefined)
            return 'not-resized' as const;
          const outcome = yield* units.forDatabase(db).run(
            unit =>
              resizeHold(unit, organizationId, held, {
                quantity: { from: held.quantity, to: previous },
                previousQuantity: undefined,
              }),
            { afterCommit: drained(db) },
          );
          return outcome._tag === 'committed'
            ? ('restored' as const)
            : ('not-resized' as const);
        }),

      record: (organizationId, movement) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          yield* commitMovement(db, organizationId, movement, undefined);
          return movement;
        }),

      restore: (organizationId, movement, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const outcome = yield* commitMovement(
            db,
            organizationId,
            movement,
            commandId,
          );
          if (outcome._tag === 'committed') {
            return { _tag: 'restored', movement } as RestoreOutcome;
          }
          return {
            _tag: 'replayed',
            movement: yield* remembered(db, StockMovement, commandId as string),
          } as RestoreOutcome;
        }),

      releaseExpired: () =>
        Effect.gen(function* () {
          let released = 0;
          const failed: Array<ExpirySweep['failed'][number]> = [];
          for (const {
            handle: db,
            organizationId,
          } of yield* directory.list()) {
            const expired = yield* Effect.tryPromise({
              try: () =>
                db
                  .collection(RESERVATION_COLLECTION)
                  .find(
                    // A Date, never its ISO string: `take` stores the
                    // entity's `Date`, and Mongo never orders a string against
                    // a date, so a string bound matched no hold at all.
                    { status: 'held', expiresAt: { $lt: new Date() } },
                    { projection: { _id: 0, id: 1 }, limit: BATCH },
                  )
                  .toArray(),
              catch: storeUnavailable,
            });
            for (const { id } of expired as unknown as ReadonlyArray<{
              id: string;
            }>) {
              // Each hold on its own: one that fails must not keep the rest
              // promised forever.
              const outcome = yield* endHold(
                db,
                organizationId,
                id,
                'released',
              ).pipe(
                Effect.catch(failure => {
                  failed.push({
                    database: db.databaseName,
                    reservationId: id,
                    failure,
                  });
                  return Effect.succeed('not-held' as const);
                }),
              );
              if (outcome === 'transitioned') released += 1;
            }
          }
          return { released, failed } as ExpirySweep;
        }),

      // Report-only (ADR 0010): each organization's counters against its own
      // ledger, totalled per offering in Mongo — the ledger is append-only, so
      // it is never read whole — and folded by `driftsOf`. Unclaimed reads, so
      // a write landing between them can show as a drift for one pass; the
      // shell confirms a drift only when the next pass finds it too.
      reconcile: () =>
        Effect.gen(function* () {
          const drifts: Array<Reconciliation['drifts'][number]> = [];
          for (const {
            handle: db,
            organizationId,
          } of yield* directory.list()) {
            const totals = (collection: string, match: object) =>
              Effect.tryPromise({
                try: async () =>
                  (
                    await db
                      .collection(collection)
                      .aggregate([
                        { $match: match },
                        {
                          $group: {
                            _id: '$offeringId',
                            quantity: { $sum: '$quantity' },
                          },
                        },
                      ])
                      .toArray()
                  ).map(row => ({
                    offeringId: String(row['_id']),
                    quantity: Number(row['quantity']),
                  })),
                catch: storeUnavailable,
              });
            const { counters, movements, held } = yield* Effect.all(
              {
                counters: Effect.tryPromise({
                  try: () =>
                    db
                      .collection(STOCK_ITEM_COLLECTION)
                      .find(
                        {},
                        {
                          projection: {
                            _id: 0,
                            offeringId: 1,
                            onHand: 1,
                            reserved: 1,
                          },
                        },
                      )
                      .toArray() as unknown as Promise<
                      Array<{
                        offeringId: string;
                        onHand: number;
                        reserved: number;
                      }>
                    >,
                  catch: storeUnavailable,
                }),
                movements: totals(MOVEMENT_COLLECTION, {}),
                held: totals(RESERVATION_COLLECTION, { status: 'held' }),
              },
              { concurrency: 'unbounded' },
            );
            drifts.push(
              ...inOrganization(
                organizationId,
                driftsOf(counters, movements, held),
              ),
            );
          }
          return { drifts };
        }),

      item: (organizationId, offeringId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const found = yield* Effect.tryPromise({
            try: () =>
              db.collection(STOCK_ITEM_COLLECTION).findOne({ offeringId }),
            catch: storeUnavailable,
          });
          return found === null ? undefined : yield* revive(StockItem, found);
        }),
    };
  }),
);
