import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  OfferingRatingsTag,
  RatingsMinCountTag,
} from '../ports/offering-ratings.js';
import { makeInMemoryOfferingRatings } from '../testing/in-memory-offering-ratings.js';
import { foldOrderRating, offeringRatings } from './fold-offering-rating.js';

const world = () => {
  const layer = Layer.mergeAll(
    Layer.succeed(OfferingRatingsTag, makeInMemoryOfferingRatings()),
    Layer.succeed(RatingsMinCountTag, 1),
  );
  return <A, E>(
    effect: Effect.Effect<A, E, OfferingRatingsTag | RatingsMinCountTag>,
  ) => Effect.runPromise(Effect.result(Effect.provide(effect, layer)));
};

const event = (id: string, stars: number, version?: number) => ({
  name: 'order.rated',
  id,
  source: 'order',
  at: '2026-12-03T10:00:00Z',
  ...(version === undefined ? {} : { version }),
  data: {
    id: 'o-1:x',
    orderId: 'o-1',
    offeringId: 'x',
    vendorId: 'v-1',
    stars,
  },
});

describe('folding order.rated (ADR 0094)', () => {
  it('folds a rating at its version, first ones at one', async () => {
    const run = world();
    expect(await run(foldOrderRating('q', event('e1', 4)))).toMatchObject({
      success: { ratingId: 'o-1:x', outcome: 'counted' },
    });
    expect(await run(foldOrderRating('q', event('e2', 2, 2)))).toMatchObject({
      success: { outcome: 'replaced' },
    });
    expect(await run(offeringRatings(['x', 'x', '', 'y']))).toMatchObject({
      success: [{ offeringId: 'x', average: 2, count: 1 }],
    });
    expect(await run(offeringRatings([]))).toMatchObject({ success: [] });
  });

  it('refuses a payload it cannot read', async () => {
    const run = world();
    expect(
      await run(foldOrderRating('q', { ...event('e1', 4), data: {} })),
    ).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Invalid' } });
  });
});
