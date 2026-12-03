import { queueNameFor } from '@entifix/amqp/transactions';
import { EventBusTag, type Subscription } from '@entifix/transactions';
import {
  foldOrderRating,
  OfferingRatingsTag,
  type RatingReport,
} from '@r10c/business-ts-marketplace-catalog';
import { ORDER_RATED } from '@r10c/business-ts-order-contracts';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Effect } from 'effect';

/**
 * `order.rated` as a `work` queue under this slice, claimed in the inbox: a
 * rating must be counted once whichever replica takes it, and a broadcast
 * would drop the ratings made while the service restarted (ADR 0094).
 */
export const ratingSubscription: Subscription = {
  slice: 'marketplace',
  pattern: ORDER_RATED,
  mode: 'work',
  maxAttempts: 5,
};

/** What a fold did, logged at the consumer — the one fork site (ADR 0064). */
export const logRatingReport = ({
  ratingId,
  outcome,
}: RatingReport): Effect.Effect<void> =>
  logSliceOutcome(
    outcome === 'counted' || outcome === 'replaced' ? 'Info' : 'Debug',
    'offering rating',
    { outcome, ratingId },
  );

/** Bind the queue and fold each rating into its offering's average. */
export const startFoldingRatings = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  // Resolved once, at boot: a handler runs with nothing left to provide.
  const ratings = yield* OfferingRatingsTag;
  const consumer = queueNameFor(ratingSubscription);
  yield* bus.subscribe(ratingSubscription, event =>
    foldOrderRating(consumer, event).pipe(
      Effect.flatMap(logRatingReport),
      Effect.provideService(OfferingRatingsTag, ratings),
      Effect.withSpan(`marketplace.${ORDER_RATED}`),
    ),
  );
});
