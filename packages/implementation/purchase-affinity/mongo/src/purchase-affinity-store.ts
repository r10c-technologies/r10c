import { Unavailable } from '@entifix/core';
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

interface OrderDocument {
  readonly orderId: string;
  readonly vendorId: string;
  readonly offeringIds: readonly string[];
  readonly state: 'placed' | 'cancelled';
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
  order: OrderOfferings,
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

const stateOf = (db: Db, session: ClientSession, orderId: string) =>
  inUnitPromise(() =>
    db
      .collection<OrderDocument>(AFFINITY_ORDER_COLLECTION)
      .findOne({ orderId }, { session }),
  ).pipe(Effect.map(record => record?.state));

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
    const record = (
      session: ClientSession,
      order: OrderOfferings,
      state: OrderDocument['state'],
      exists: boolean,
    ) =>
      inUnitPromise<unknown>(() =>
        exists
          ? orders.updateOne(
              { orderId: order.orderId },
              { $set: { state } },
              { session },
            )
          : orders.insertOne(
              {
                orderId: order.orderId,
                vendorId: order.vendorId,
                offeringIds: [...order.offeringIds],
                state,
              },
              { session },
            ),
      );

    return {
      placed: (claim, order) =>
        Effect.map(
          units.run(
            unit =>
              Effect.gen(function* () {
                const session = unit.handle.session;
                const state = yield* stateOf(db, session, order.orderId);
                if (state === 'cancelled') return 'cancelledFirst' as const;
                if (state === 'placed') return 'duplicate' as const;
                yield* record(session, order, 'placed', false);
                yield* movePairs(db, session, order, 1);
                return 'counted' as const;
              }),
            { claim: { kind: 'event', ...claim } },
          ),
          outcome =>
            outcome._tag === 'committed' ? outcome.value : 'duplicate',
        ),
      cancelled: (claim, order) =>
        Effect.map(
          units.run(
            unit =>
              Effect.gen(function* () {
                const session = unit.handle.session;
                const state = yield* stateOf(db, session, order.orderId);
                if (state === 'cancelled') return 'duplicate' as const;
                yield* record(session, order, 'cancelled', state === 'placed');
                if (state === undefined) return 'tombstoned' as const;
                yield* movePairs(db, session, order, -1);
                return 'uncounted' as const;
              }),
            { claim: { kind: 'event', ...claim } },
          ),
          outcome =>
            outcome._tag === 'committed' ? outcome.value : 'duplicate',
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
