import { Effect } from 'effect';

import { averageOf, type OfferingRatings } from '../ports/offering-ratings';
import { type AffinityClaim } from '../ports/purchase-affinity';

/**
 * An {@link OfferingRatings} held in memory, held to the Mongo store's
 * contract (`describeOfferingRatingsContract`). One fold at a time, so it
 * proves nothing about concurrency (ADR 0063).
 */
export const makeInMemoryOfferingRatings = (): OfferingRatings => {
  const claims = new Set<string>();
  const lines = new Map<string, { stars: number; version: number }>();
  const sums = new Map<string, { sum: number; count: number }>();
  const claimed = (claim: AffinityClaim) => {
    const key = `${claim.consumer}/${claim.eventId}`;
    if (claims.has(key)) return true;
    claims.add(key);
    return false;
  };
  return {
    fold: (claim, rating) =>
      Effect.sync(() => {
        if (claimed(claim)) return 'duplicate' as const;
        const line = lines.get(rating.ratingId);
        if (line !== undefined && line.version >= rating.version)
          return 'stale' as const;
        lines.set(rating.ratingId, {
          stars: rating.stars,
          version: rating.version,
        });
        const total = sums.get(rating.offeringId) ?? { sum: 0, count: 0 };
        sums.set(rating.offeringId, {
          sum: total.sum + rating.stars - (line?.stars ?? 0),
          count: total.count + (line === undefined ? 1 : 0),
        });
        return line === undefined
          ? ('counted' as const)
          : ('replaced' as const);
      }),
    summariesOf: (offeringIds, minCount) =>
      Effect.sync(() =>
        offeringIds.flatMap(offeringId => {
          const total = sums.get(offeringId);
          return total === undefined || total.count < minCount
            ? []
            : [
                {
                  offeringId,
                  average: averageOf(total.sum, total.count),
                  count: total.count,
                },
              ];
        }),
      ),
  };
};
