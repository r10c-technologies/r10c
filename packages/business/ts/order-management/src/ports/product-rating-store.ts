import type { StoreFault } from '@entifix/core';
import { Context, type Effect } from 'effect';

/**
 * One order line's rating, in the `order` store
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * Its id is `<orderId>:<offeringId>`: one per line, rated again in place.
 * Not an entity: nothing lists or edits it, and nothing reads it but the
 * projection its events feed.
 */
export interface ProductRating {
  readonly id: string;
  readonly orderId: string;
  readonly groupId: string;
  readonly vendorId: string;
  readonly offeringId: string;
  /** Whole stars, one to five. */
  readonly stars: number;
  readonly ratedAt: Date;
  /** Bumped by every rating of the line, the order its events carry. */
  readonly version: number;
}

/**
 * The ratings of order lines. `rate` writes a line's rating — the first, or
 * one replacing it — and announces `order.rated` at its new version in the
 * same unit, so the projection hears every rating exactly as it stands.
 */
export interface ProductRatingStore {
  readonly rate: (
    rating: Omit<ProductRating, 'version'>,
  ) => Effect.Effect<ProductRating, StoreFault>;
}

export class ProductRatingStoreTag extends Context.Service<
  ProductRatingStoreTag,
  ProductRatingStore
>()('ProductRatingStoreTag') {}
