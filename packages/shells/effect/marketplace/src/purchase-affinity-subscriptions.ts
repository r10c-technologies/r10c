import { queueNameFor } from '@entifix/amqp/transactions';
import { EventBusTag, type Subscription } from '@entifix/transactions';
import {
  type AffinityReport,
  foldCancelledOrder,
  foldPlacedOrder,
  PurchaseAffinityTag,
} from '@r10c/business-ts-marketplace-catalog';
import {
  ORDER_CANCELLED,
  ORDER_PLACED,
} from '@r10c/business-ts-order-contracts';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Effect } from 'effect';

/**
 * One subscription per name, each a `work` queue under this slice: a pair
 * must be counted once whichever replica takes the message, and a broadcast
 * would drop the orders placed while the service restarted. Two queues, so a
 * cancellation can overtake its placement — the store's order record is what
 * makes that safe (ADR 0087 §4). `maxAttempts` is a literal because
 * `x-delivery-limit` is immutable once the queue exists.
 */
export const affinitySubscription = (pattern: string): Subscription => ({
  slice: 'marketplace',
  pattern,
  mode: 'work',
  maxAttempts: 5,
});

/**
 * What a fold did, logged at the consumer — the one fork site the fold runs
 * under (ADR 0064). A redelivery and an order of one offering are routine; a
 * cancellation that overtook its placement is worth knowing about.
 */
export const logAffinityReport = ({
  event,
  orderId,
  outcome,
}: AffinityReport): Effect.Effect<void> =>
  logSliceOutcome(
    outcome === 'counted' || outcome === 'uncounted' ? 'Info' : 'Debug',
    'purchase affinity',
    { outcome, event, orderId },
  );

/** Bind both queues and fold every order into the pair counts. */
export const startLearningAffinity = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  // Resolved once, at boot: a handler runs with nothing left to provide.
  const affinity = yield* PurchaseAffinityTag;
  for (const [pattern, fold] of [
    [ORDER_PLACED, foldPlacedOrder],
    [ORDER_CANCELLED, foldCancelledOrder],
  ] as const) {
    const consumes = affinitySubscription(pattern);
    const consumer = queueNameFor(consumes);
    yield* bus.subscribe(consumes, event =>
      fold(consumer, event).pipe(
        Effect.flatMap(logAffinityReport),
        Effect.provideService(PurchaseAffinityTag, affinity),
        Effect.withSpan(`marketplace.${pattern}`),
      ),
    );
  }
});
