import { type Contention, Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  pairsOf,
  PurchaseAffinityTag,
} from '@r10c/business-ts-marketplace-catalog';
import type { OrderOfferings } from '@r10c/business-ts-order-contracts';
import { Effect, Layer } from 'effect';
import type { ClientSession, Db } from 'mongodb';

/** How often two offerings of one vendor were bought in one order. */
export const AFFINITY_PAIR_COLLECTION = 'purchase-affinity-pair';

/** One record per order folded: what to undo, and which way it went. */
export const AFFINITY_ORDER_COLLECTION = 'purchase-affinity-order';

interface PairDocument {
  readonly vendorId: string;
  readonly offeringId: string;
  readonly withOfferingId: string;
  readonly count: number;
}

/**
 * One order as the folds have seen it: `placed` (its lines, unpaid), `paid`
 * (its payment, before its lines), `counted`, or `cancelled`. The lines are
 * absent until its placement arrives.
 */
interface OrderDocument {
  readonly orderId: string;
  readonly state: 'placed' | 'paid' | 'counted' | 'cancelled';
  readonly vendorId?: string;
  readonly offeringIds?: readonly string[];
}

const unavailable = () => new Unavailable({ dependency: 'mongo' });

const promise = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: unavailable });

const inUnitPromise = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: mongoUnitFault });

/**
 * One pair document per direction, and the read "what goes with this one"
 * walks one index in count order; one record per order.
 */
export const ensureAffinityIndexes = (db: Db) =>
  promise(async () => {
    const pairs = db.collection(AFFINITY_PAIR_COLLECTION);
    await pairs.createIndex(
      { vendorId: 1, offeringId: 1, withOfferingId: 1 },
      { unique: true },
    );
    await pairs.createIndex({ offeringId: 1, count: -1 });
    await db
      .collection(AFFINITY_ORDER_COLLECTION)
      .createIndex({ orderId: 1 }, { unique: true });
  });

/**
 * Move every pair an order holds by `by`, both directions, in the unit's
 * transaction. ⚠️ `$inc` only (ADR 0010): two orders of one pair folding at
 * once meet as a write conflict, which reruns the later unit, never as a lost
 * count.
 */
const movePairs = (
  db: Db,
  session: ClientSession,
  order: Pick<OrderOfferings, 'vendorId' | 'offeringIds'>,
  by: 1 | -1,
) =>
  Effect.forEach(
    pairsOf(order.offeringIds).flatMap(([first, second]) => [
      [first, second] as const,
      [second, first] as const,
    ]),
    ([offeringId, withOfferingId]) =>
      inUnitPromise(() =>
        db
          .collection<PairDocument>(AFFINITY_PAIR_COLLECTION)
          .updateOne(
            { vendorId: order.vendorId, offeringId, withOfferingId },
            { $inc: { count: by } },
            { upsert: true, session },
          ),
      ),
    { discard: true },
  );

/** A placed or counted record's lines: its placement wrote them. */
const linesOf = (record: OrderDocument) => ({
  vendorId: String(record.vendorId),
  offeringIds: record.offeringIds as readonly string[],
});

const recordOf = (db: Db, session: ClientSession, orderId: string) =>
  inUnitPromise(() =>
    db
      .collection<OrderDocument>(AFFINITY_ORDER_COLLECTION)
      .findOne({ orderId }, { session }),
  );

/**
 * The `purchase-affinity` store over Mongo, written by the marketplace slice
 * alone ([ADR 0087](../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md)).
 * Each fold runs in one transaction with its inbox claim, and the order
 * record decides which of a placement and its cancellation came first.
 */
export const MongoPurchaseAffinityLayer = Layer.effect(
  PurchaseAffinityTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    yield* ensureAffinityIndexes(db);
    const orders = db.collection<OrderDocument>(AFFINITY_ORDER_COLLECTION);
    /** Write the order's record as `state`, with whatever else is given. */
    const write = (
      session: ClientSession,
      orderId: string,
      state: OrderDocument['state'],
      lines: Pick<OrderDocument, 'vendorId' | 'offeringIds'> = {},
    ) =>
      inUnitPromise(() =>
        orders.updateOne(
          { orderId },
          {
            $set: {
              state,
              ...(lines.vendorId === undefined
                ? {}
                : { vendorId: lines.vendorId }),
              ...(lines.offeringIds === undefined
                ? {}
                : { offeringIds: [...lines.offeringIds] }),
            },
          },
          { session, upsert: true },
        ),
      );
    /** One fold, in one unit with its inbox claim; a claimed one is a duplicate. */
    const fold = <A extends string>(
      claim: { readonly consumer: string; readonly eventId: string },
      body: (
        session: ClientSession,
      ) => Effect.Effect<A, Unavailable | Contention>,
    ) =>
      Effect.map(
        units.run(unit => body(unit.handle.session), {
          claim: { kind: 'event', ...claim },
        }),
        outcome =>
          outcome._tag === 'committed' ? outcome.value : ('duplicate' as const),
      );

    return {
      placed: (claim, order) =>
        fold(claim, session =>
          Effect.gen(function* () {
            const state = (yield* recordOf(db, session, order.orderId))?.state;
            if (state === 'cancelled') return 'cancelledFirst' as const;
            if (state === 'placed' || state === 'counted')
              return 'duplicate' as const;
            if (state === 'paid') {
              yield* write(session, order.orderId, 'counted', order);
              yield* movePairs(db, session, order, 1);
              return 'counted' as const;
            }
            yield* write(session, order.orderId, 'placed', order);
            return 'recorded' as const;
          }),
        ),
      paid: (claim, orderId) =>
        fold(claim, session =>
          Effect.gen(function* () {
            const record = yield* recordOf(db, session, orderId);
            if (record?.state === 'cancelled') return 'cancelledFirst' as const;
            if (record?.state === 'paid' || record?.state === 'counted')
              return 'duplicate' as const;
            if (record === null) {
              yield* write(session, orderId, 'paid');
              return 'awaitingLines' as const;
            }
            yield* write(session, orderId, 'counted');
            yield* movePairs(db, session, linesOf(record), 1);
            return 'counted' as const;
          }),
        ),
      cancelled: (claim, orderId) =>
        fold(claim, session =>
          Effect.gen(function* () {
            const record = yield* recordOf(db, session, orderId);
            if (record?.state === 'cancelled') return 'duplicate' as const;
            yield* write(session, orderId, 'cancelled');
            if (record?.state !== 'counted') return 'tombstoned' as const;
            yield* movePairs(db, session, linesOf(record), -1);
            return 'uncounted' as const;
          }),
        ),
      companionsOf: (offeringId, { minOrders, limit }) =>
        promise(() =>
          db
            .collection<PairDocument>(AFFINITY_PAIR_COLLECTION)
            .find({ offeringId, count: { $gte: minOrders } })
            .sort({ count: -1, withOfferingId: 1 })
            .limit(limit)
            .toArray(),
        ).pipe(Effect.map(pairs => pairs.map(pair => pair.withOfferingId))),
    };
  }),
);
