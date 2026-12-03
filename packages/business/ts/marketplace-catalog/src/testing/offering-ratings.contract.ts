import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { OfferingRatings } from '../ports/offering-ratings';

const claim = (eventId: string) => ({ consumer: 'q', eventId });

const rating = (
  ratingId: string,
  stars: number,
  version = 1,
  offeringId = 'x',
) => ({ ratingId, offeringId, stars, version });

/**
 * What every {@link OfferingRatings} must guarantee, observed through the
 * port alone (ADR 0063, ADR 0094): a line counted once, replaced by a later
 * version and never by an earlier one, each message folded once, and a
 * summary only past the minimum.
 */
export const describeOfferingRatingsContract = (
  name: string,
  make: () => Promise<OfferingRatings> | OfferingRatings,
) => {
  describe(`${name} — the offering ratings contract`, () => {
    it('counts each line once and replaces it by a later rating', async () => {
      const store = await make();
      const fold = (id: string, r: ReturnType<typeof rating>) =>
        Effect.runPromise(store.fold(claim(id), r));

      expect(await fold('e1', rating('o-1:x', 4))).toBe('counted');
      expect(await fold('e2', rating('o-2:x', 5))).toBe('counted');
      expect(await fold('e3', rating('o-1:x', 2, 2))).toBe('replaced');
      expect(await fold('e3', rating('o-1:x', 2, 2))).toBe('duplicate');
      expect(await fold('e4', rating('o-1:x', 5, 1))).toBe('stale');

      expect(await Effect.runPromise(store.summariesOf(['x', 'y'], 2))).toEqual(
        [{ offeringId: 'x', average: 3.5, count: 2 }],
      );
      expect(await Effect.runPromise(store.summariesOf(['x'], 3))).toEqual([]);
    });
  });
};
