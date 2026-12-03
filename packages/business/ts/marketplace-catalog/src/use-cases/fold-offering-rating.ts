import type { DomainEvent } from '@entifix/core';
import { readOrderRating } from '@r10c/business-ts-order-contracts';
import { Effect } from 'effect';

import {
  OfferingRatingsTag,
  RATING_SUMMARIES_LIMIT,
  type RatingFold,
  RatingsMinCountTag,
} from '../ports/offering-ratings';

/** What one fold did, for the slice shell to log at its consumer (ADR 0064). */
export interface RatingReport {
  readonly ratingId: string;
  readonly outcome: RatingFold;
}

/**
 * `order.rated`: fold one line's rating into its offering's sum, ordered on
 * the rating's version so a replaced rating never comes back
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * An event without a version is the first one: the order store writes
 * every rating at one.
 */
export const foldOrderRating = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const rating = yield* readOrderRating(event.data);
    const outcome = yield* (yield* OfferingRatingsTag).fold(
      { consumer, eventId: event.id },
      { ...rating, version: event.version ?? 1 },
    );
    return { ratingId: rating.ratingId, outcome } satisfies RatingReport;
  });

/**
 * The ratings the storefront shows for these offerings: only those rated
 * often enough (ADR 0094), at most {@link RATING_SUMMARIES_LIMIT} asked at
 * once, each asked once.
 */
export const offeringRatings = (offeringIds: readonly string[]) =>
  Effect.gen(function* () {
    const ids = Array.from(new Set(offeringIds.filter(id => id !== ''))).slice(
      0,
      RATING_SUMMARIES_LIMIT,
    );
    if (ids.length === 0) return [];
    return yield* (yield* OfferingRatingsTag).summariesOf(
      ids,
      yield* RatingsMinCountTag,
    );
  });
