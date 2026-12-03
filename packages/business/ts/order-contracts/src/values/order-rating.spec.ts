import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { ratingIdOf, readOrderRating } from './order-rating.js';

const run = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.result(effect));

describe('readOrderRating', () => {
  it('reads the rating a fold needs', async () => {
    expect(
      await run(
        readOrderRating({
          id: 'o-1:x',
          orderId: 'o-1',
          offeringId: 'x',
          vendorId: 'v-1',
          stars: 4,
        }),
      ),
    ).toMatchObject({
      success: { ratingId: 'o-1:x', offeringId: 'x', stars: 4 },
    });
  });

  it('refuses half stars, a sixth star and a missing offering', async () => {
    for (const data of [
      { id: 'r', orderId: 'o', offeringId: 'x', vendorId: 'v', stars: 4.5 },
      { id: 'r', orderId: 'o', offeringId: 'x', vendorId: 'v', stars: 6 },
      { id: 'r', orderId: 'o', vendorId: 'v', stars: 3 },
    ])
      expect(await run(readOrderRating(data))).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'Invalid' },
      });
  });

  it('names one rating per order line', () => {
    expect(ratingIdOf('o-1', 'x')).toBe('o-1:x');
  });
});
