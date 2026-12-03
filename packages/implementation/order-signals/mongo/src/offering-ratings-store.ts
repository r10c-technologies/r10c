import { type Contention, Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  averageOf,
  OfferingRatingsTag,
  type RatingFold,
} from '@r10c/business-ts-marketplace-catalog';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

/** Each offering's sum of stars and how many lines rated it. */
export const OFFERING_RATING_COLLECTION = 'offering-rating';

/** Each order line's last folded rating: what a replacement moves by. */
export const OFFERING_RATING_LINE_COLLECTION = 'offering-rating-line';

interface SummaryDocument {
  readonly offeringId: string;
  readonly sum: number;
  readonly count: number;
}

interface LineDocument {
  readonly ratingId: string;
  readonly offeringId: string;
  readonly stars: number;
  readonly version: number;
}

const unavailable = () => new Unavailable({ dependency: 'mongo' });

const inUnitPromise = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: mongoUnitFault });

export const ensureOfferingRatingIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      await db
        .collection(OFFERING_RATING_COLLECTION)
        .createIndex({ offeringId: 1 }, { unique: true });
      await db
        .collection(OFFERING_RATING_LINE_COLLECTION)
        .createIndex({ ratingId: 1 }, { unique: true });
    },
    catch: unavailable,
  });

/**
 * The `offering-rating` store over Mongo, written by the marketplace slice
 * alone ([ADR 0094](../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * Each fold runs in one transaction with its inbox claim; the line's record
 * orders ratings on their version, and the sum moves by `$inc` only, so two
 * folds of one offering meet as a write conflict and never as a lost count.
 */
export const MongoOfferingRatingsLayer = Layer.effect(
  OfferingRatingsTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    yield* ensureOfferingRatingIndexes(db);

    return {
      fold: (claim, rating) =>
        Effect.map(
          units.run(
            unit =>
              Effect.gen(function* () {
                const { session } = unit.handle;
                const lines = db.collection<LineDocument>(
                  OFFERING_RATING_LINE_COLLECTION,
                );
                const line = yield* inUnitPromise(() =>
                  lines.findOne({ ratingId: rating.ratingId }, { session }),
                );
                if (line !== null && line.version >= rating.version)
                  return 'stale' as RatingFold;
                yield* inUnitPromise(() =>
                  lines.updateOne(
                    { ratingId: rating.ratingId },
                    {
                      $set: {
                        offeringId: rating.offeringId,
                        stars: rating.stars,
                        version: rating.version,
                      },
                    },
                    { upsert: true, session },
                  ),
                );
                yield* inUnitPromise(() =>
                  db
                    .collection<SummaryDocument>(OFFERING_RATING_COLLECTION)
                    .updateOne(
                      { offeringId: rating.offeringId },
                      {
                        $inc: {
                          sum: rating.stars - (line?.stars ?? 0),
                          count: line === null ? 1 : 0,
                        },
                      },
                      { upsert: true, session },
                    ),
                );
                return (line === null ? 'counted' : 'replaced') as RatingFold;
              }) as Effect.Effect<RatingFold, Unavailable | Contention>,
            { claim: { kind: 'event', ...claim } },
          ),
          outcome =>
            outcome._tag === 'committed'
              ? outcome.value
              : ('duplicate' as const),
        ),
      summariesOf: (offeringIds, minCount) =>
        Effect.tryPromise({
          try: () =>
            db
              .collection<SummaryDocument>(OFFERING_RATING_COLLECTION)
              .find({
                offeringId: { $in: [...offeringIds] },
                count: { $gte: minCount },
              })
              .toArray(),
          catch: unavailable,
        }).pipe(
          Effect.map(summaries =>
            summaries.map(summary => ({
              offeringId: summary.offeringId,
              average: averageOf(summary.sum, summary.count),
              count: summary.count,
            })),
          ),
        ),
    };
  }),
);
