import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { ProductRatingStore } from '../ports/product-rating-store';

const AT = new Date('2026-12-03T10:00:00.000Z');

/** A rating of `offeringId` on order `ord-1`. */
export const aProductRating = (offeringId: string, stars: number) => ({
  id: `ord-1:${offeringId}`,
  orderId: 'ord-1',
  groupId: 'grp-1',
  vendorId: 'v-1',
  offeringId,
  stars,
  ratedAt: AT,
});

/**
 * What every {@link ProductRatingStore} must guarantee, observed through the
 * port alone (ADR 0063, ADR 0094): a line's rating is written once and
 * replaced in place, each write at the next version.
 */
export const describeProductRatingStoreContract = (
  name: string,
  make: () => Promise<ProductRatingStore> | ProductRatingStore,
) => {
  describe(`${name} — the product rating store contract`, () => {
    it('writes a line’s first rating at version 1', async () => {
      const store = await make();
      const rated = await Effect.runPromise(store.rate(aProductRating('x', 4)));
      expect(rated).toMatchObject({ id: 'ord-1:x', stars: 4, version: 1 });
    });

    it('replaces a rating in place, at the next version, line by line', async () => {
      const store = await make();
      await Effect.runPromise(store.rate(aProductRating('x', 4)));
      await Effect.runPromise(store.rate(aProductRating('y', 5)));
      const again = await Effect.runPromise(store.rate(aProductRating('x', 2)));
      expect(again).toMatchObject({ stars: 2, version: 2 });
    });
  });
};
