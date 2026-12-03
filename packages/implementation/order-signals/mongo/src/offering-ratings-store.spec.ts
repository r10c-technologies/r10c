import { isStoreFault } from '@entifix/core';
import {
  type OfferingRatings,
  OfferingRatingsTag,
} from '@r10c/business-ts-marketplace-catalog';
import { describeOfferingRatingsContract } from '@r10c/business-ts-marketplace-catalog/testing';
import { mongoCellWorld } from '@r10c/testing-cells/mongo';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  MongoOfferingRatingsLayer,
  OFFERING_RATING_COLLECTION,
  OFFERING_RATING_LINE_COLLECTION,
} from './offering-ratings-store.js';

const world = () => {
  const cell = mongoCellWorld(MongoOfferingRatingsLayer, {
    source: 'marketplace',
  });
  const run = <A, E>(use: (store: OfferingRatings) => Effect.Effect<A, E>) =>
    cell.run(Effect.flatMap(OfferingRatingsTag, use));
  return { ...cell, run };
};

describeOfferingRatingsContract('the Mongo cell', async () => {
  const { run } = world();
  // One world per subject: each port call runs in a fresh scope over the
  // same fake, which is where the state lives.
  return {
    fold: (claim, rating) =>
      Effect.promise(() => run(store => store.fold(claim, rating))),
    summariesOf: (ids, min) =>
      Effect.promise(() => run(store => store.summariesOf(ids, min))),
  };
});

describe('the Mongo offering ratings cell', () => {
  it('keeps a sum and a count per offering, and each line’s last stars', async () => {
    const { fake, run } = world();
    await run(store =>
      store.fold(
        { consumer: 'q', eventId: 'e1' },
        { ratingId: 'o-1:x', offeringId: 'x', stars: 4, version: 1 },
      ),
    );

    expect(fake.read(OFFERING_RATING_COLLECTION)).toEqual([
      expect.objectContaining({ offeringId: 'x', sum: 4, count: 1 }),
    ]);
    expect(fake.read(OFFERING_RATING_LINE_COLLECTION)).toEqual([
      expect.objectContaining({ ratingId: 'o-1:x', stars: 4, version: 1 }),
    ]);
  });

  it('answers a driver failure as a store fault', async () => {
    const { fake, run } = world();
    for (const [operation, use] of [
      [
        'find',
        (store: OfferingRatings) => Effect.asVoid(store.summariesOf(['x'], 1)),
      ],
      [
        'findOne',
        (store: OfferingRatings) =>
          Effect.asVoid(
            store.fold(
              { consumer: 'q', eventId: 'e9' },
              { ratingId: 'r', offeringId: 'x', stars: 3, version: 1 },
            ),
          ),
      ],
    ] as const) {
      const failure = await run(store =>
        Effect.sync(() =>
          fake.failOnce(operation, new Error('connection reset')),
        ).pipe(Effect.andThen(Effect.flip(use(store)))),
      );
      expect(isStoreFault(failure)).toBe(true);
    }
  });
});
