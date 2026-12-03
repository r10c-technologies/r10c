import type { StoreFailure, StoreFault } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { AffinityClaim } from './purchase-affinity';

/** One line's rating as the projection folds it, at its version. */
export interface RatingToFold {
  readonly ratingId: string;
  readonly offeringId: string;
  readonly stars: number;
  /** The rating's version: a later one replaces an earlier one. */
  readonly version: number;
}

/**
 * What folding a rating did: `counted` a line rated for the first time;
 * `replaced` an earlier rating of the line; `stale` — a newer rating of the
 * line was already folded; `duplicate` — this message was already folded.
 */
export type RatingFold = 'counted' | 'replaced' | 'stale' | 'duplicate';

/** One offering's ratings as the storefront shows them. */
export interface OfferingRatingSummary {
  readonly offeringId: string;
  /** The mean of its ratings, to one decimal. */
  readonly average: number;
  readonly count: number;
}

/**
 * The `offering-rating` store: how buyers rated each offering
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)),
 * a projection of the order store's ratings.
 *
 * An implementation keeps each order line's last rating beside the sum and
 * the count, so a rating replaced moves the sum by the difference and leaves
 * the count, and counts each message once — by `$inc`, never by reading a
 * count and writing it back (ADR 0010). It holds no buyer and no order: a
 * rating id names a line, and a summary names an offering.
 */
export interface OfferingRatings {
  readonly fold: (
    claim: AffinityClaim,
    rating: RatingToFold,
  ) => Effect.Effect<RatingFold, StoreFailure>;
  /** The summaries of these offerings rated at least `minCount` times. */
  readonly summariesOf: (
    offeringIds: readonly string[],
    minCount: number,
  ) => Effect.Effect<readonly OfferingRatingSummary[], StoreFault>;
}

export class OfferingRatingsTag extends Context.Service<
  OfferingRatingsTag,
  OfferingRatings
>()('OfferingRatingsTag') {}

/**
 * The fewest ratings an offering must hold before its average is shown —
 * the `marketplace / ratingsMinCount` configuration row (ADR 0094). One
 * rating shown alone is one buyer's opinion presented as the crowd's.
 */
export class RatingsMinCountTag extends Context.Service<
  RatingsMinCountTag,
  number
>()('RatingsMinCountTag') {}

/** The most offerings one summary read answers. */
export const RATING_SUMMARIES_LIMIT = 48;

/** A mean, to one decimal, as every implementation answers it. */
export const averageOf = (sum: number, count: number) =>
  Math.round((sum / count) * 10) / 10;
