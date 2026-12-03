import { Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  drainOutboxNow,
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import { ORDER_RATED, orderAudience } from '@r10c/business-ts-order-contracts';
import {
  type ProductRating,
  ProductRatingStoreTag,
} from '@r10c/business-ts-order-management';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

/** One document per order line, `id` = `<orderId>:<offeringId>`. */
export const PRODUCT_RATING_COLLECTION = 'product-rating';

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

export const ensureProductRatingIndexes = (db: Db) =>
  Effect.tryPromise({
    try: () =>
      db
        .collection(PRODUCT_RATING_COLLECTION)
        .createIndex({ id: 1 }, { name: 'id_1', unique: true }),
    catch: storeUnavailable,
  });

/**
 * Order lines' ratings in the `order` store
 * ([ADR 0094](../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * A rating is one upsert that bumps the line's version, and its
 * `order.rated` leaves from the same unit at that version — so a projection
 * ordering on the version never takes an older rating over a newer one.
 */
export const MongoProductRatingStoreLayer = Layer.effect(
  ProductRatingStoreTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    const bus = yield* EventBusTag;
    const maxAttempts = yield* OutboxMaxAttempts;
    const source = yield* EventSourceTag;

    yield* ensureProductRatingIndexes(db);

    const afterCommit = drainOutboxNow(db).pipe(
      Effect.provideService(EventBusTag, bus),
      Effect.provideService(OutboxMaxAttempts, maxAttempts),
    );

    return {
      rate: rating =>
        Effect.gen(function* () {
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                const ratings = handle.collection(PRODUCT_RATING_COLLECTION);
                yield* Effect.tryPromise({
                  try: () =>
                    ratings.updateOne(
                      { id: rating.id },
                      {
                        $set: {
                          orderId: rating.orderId,
                          groupId: rating.groupId,
                          vendorId: rating.vendorId,
                          offeringId: rating.offeringId,
                          stars: rating.stars,
                          ratedAt: rating.ratedAt,
                        },
                        $inc: { version: 1 },
                      },
                      { upsert: true, session },
                    ),
                  catch: mongoUnitFault,
                });
                const written = yield* Effect.tryPromise({
                  try: () =>
                    ratings.findOne(
                      { id: rating.id },
                      { projection: { _id: 0, version: 1 }, session },
                    ),
                  catch: mongoUnitFault,
                });
                const stored: ProductRating = {
                  ...rating,
                  version: Number(written?.['version']),
                };
                unit.emit({
                  name: ORDER_RATED,
                  id: `${stored.id}:${String(stored.version)}`,
                  source,
                  at: new Date().toISOString(),
                  correlationId: stored.orderId,
                  aggregate: { type: 'product-rating', id: stored.id },
                  version: stored.version,
                  // The vendor's own pages hear it; the buyer is the one who
                  // rated, and a rating names nobody else.
                  audience: orderAudience({ vendorId: stored.vendorId }),
                  data: {
                    id: stored.id,
                    orderId: stored.orderId,
                    offeringId: stored.offeringId,
                    vendorId: stored.vendorId,
                    stars: stored.stars,
                  },
                });
                return stored;
              }),
            { afterCommit },
          );
          if (outcome._tag === 'committed') return outcome.value;
          return yield* Effect.fail(storeUnavailable());
        }),
    };
  }),
);
