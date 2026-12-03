import { Effect } from 'effect';

import type {
  ProductRating,
  ProductRatingStore,
} from '../ports/product-rating-store';

/** What the in-memory store announced, as the Mongo store's outbox would. */
export interface AnnouncedRating {
  readonly name: 'order.rated';
  readonly ratingId: string;
  readonly stars: number;
  readonly version: number;
}

/**
 * A {@link ProductRatingStore} held in memory, held to the same contract as
 * the Mongo store (`describeProductRatingStoreContract`).
 */
export const makeInMemoryProductRatingStore = () => {
  const ratings = new Map<string, ProductRating>();
  const announced: AnnouncedRating[] = [];
  const store: ProductRatingStore = {
    rate: rating =>
      Effect.sync(() => {
        const stored = {
          ...rating,
          version: (ratings.get(rating.id)?.version ?? 0) + 1,
        };
        ratings.set(rating.id, stored);
        announced.push({
          name: 'order.rated',
          ratingId: stored.id,
          stars: stored.stars,
          version: stored.version,
        });
        return stored;
      }),
  };
  return { store, ratings, announced };
};
