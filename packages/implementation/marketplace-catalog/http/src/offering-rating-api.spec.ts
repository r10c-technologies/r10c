import {
  OfferingRatingsTag,
  RatingsMinCountTag,
} from '@r10c/business-ts-marketplace-catalog';
import { makeInMemoryOfferingRatings } from '@r10c/business-ts-marketplace-catalog/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { offeringRatingEndpoints } from './offering-rating-api.js';

describe('the offering-rating endpoint (ADR 0094)', () => {
  const [ratings] = offeringRatingEndpoints;

  it('is a public read', () => {
    expect(ratings.descriptor).toMatchObject({
      method: 'GET',
      path: '/api/offering-rating',
      guard: { kind: 'public' },
    });
  });

  it('answers the offerings rated often enough, and nothing for none asked', async () => {
    const store = makeInMemoryOfferingRatings();
    for (const [id, stars] of [
      ['o-1:x', 5],
      ['o-2:x', 4],
      ['o-3:y', 1],
    ] as const)
      await Effect.runPromise(
        store.fold(
          { consumer: 'q', eventId: id },
          { ratingId: id, offeringId: id.slice(-1), stars, version: 1 },
        ),
      );
    const layer = Layer.mergeAll(
      Layer.succeed(OfferingRatingsTag, store),
      Layer.succeed(RatingsMinCountTag, 2),
    );
    const ask = (query: { ids?: string }) =>
      Effect.runPromise(
        ratings.handler({ query } as never).pipe(Effect.provide(layer)),
      );

    expect(await ask({ ids: 'x,y' })).toEqual({
      items: [{ offeringId: 'x', average: 4.5, count: 2 }],
    });
    expect(await ask({})).toEqual({ items: [] });
  });
});
