import { Unavailable } from '@entifix/core';
import {
  EventBusTag,
  FlowEngineTag,
  type FlowState,
  type Subscription,
} from '@entifix/transactions';
import { confirmedBySeller } from '@r10c/business-ts-sales-vocabulary';
import {
  confirmedAnswerOf,
  paymentCorrelation,
} from '@r10c/shells-effect-flow-catalog';
import { Effect } from 'effect';

/**
 * The order events a payment-link order's wait is answered with: the seller's
 * confirmation, and the cancellation an expiry or a withdrawal announces.
 */
const OUTCOME_OF: Readonly<Record<string, string>> = {
  'order.payment-confirmed': 'confirmed',
  'order.cancelled': 'cancelled',
};

/**
 * Deliveries an answer may spend before it is quarantined (ADR 0030): room for
 * a confirmation that landed between the order's commit point and its flow
 * parking on the wait.
 */
const MAX_ATTEMPTS = 5;

/**
 * Both events on one `work` queue, as the delivery flow's reports are:
 * replicas share it, and an answer reaches exactly one of them (ADR 0081 §4).
 */
export const paymentSignalsSubscription: Subscription = {
  slice: 'transaction',
  pattern: 'order.*',
  mode: 'work',
  maxAttempts: MAX_ATTEMPTS,
};

type OrderFacts = {
  readonly groupId?: unknown;
  readonly vendorId?: unknown;
  readonly paymentMethod?: unknown;
  readonly paymentReference?: unknown;
};

/** A flow in one of these will never park on a wait again. */
const ENDED: ReadonlySet<FlowState> = new Set<FlowState>([
  'completed',
  'compensated',
  'failed',
  'interrupted',
  'stranded',
]);

/** Retried by redelivery: the flow may simply not have reached its wait. */
const notParkedYet = Effect.fail(
  new Unavailable({ dependency: 'checkout flow' }),
);

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

/**
 * Completes a payment-link order's wait with what became of it. The flow is
 * found by the order's group and vendor — known when the checkout was
 * composed, unlike the order's own id — never by anything the seller carries.
 *
 * - **Not parked yet**, for an order paid by link, is a technical failure: the
 *   message is redelivered and retried rather than lost.
 * - **Any other order** never waits, so an event about one is let go — which
 *   is every cancellation that is not a link's.
 * - **Refused** — a wait already answered — is let go: a second delivery finds
 *   the wait claimed, which is the dedupe.
 * - **Not parked, and the flow has ended** — a second delivery of an answer
 *   the flow already took and ran past — is let go too. Delivery is
 *   at-least-once, and the flow's id is the order's group, so asking the
 *   engine tells "not parked yet" from "long gone". Retrying the second would
 *   spend every attempt and quarantine an answer that had already landed.
 */
export const startPaymentSignals = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  const engine = yield* FlowEngineTag;

  yield* bus.subscribe(paymentSignalsSubscription, event => {
    const outcome = OUTCOME_OF[event.name];
    const order = (event.data ?? {}) as OrderFacts;
    if (
      outcome === undefined ||
      !filled(order.groupId) ||
      !filled(order.vendorId) ||
      !filled(order.paymentMethod) ||
      !confirmedBySeller(order.paymentMethod)
    ) {
      return Effect.void;
    }
    return engine
      .signalCorrelated(paymentCorrelation(order.groupId, order.vendorId), {
        outcome,
        // The wait provides it to the step that records the payment, which
        // reads the number from the flow and never from the order (ADR 0081 §2).
        ...(filled(order.paymentReference)
          ? { paymentReference: order.paymentReference }
          : {}),
        // A confirmation answers with the order as confirmed — its document
        // and its parcel's lines — which a seller's adjustment may have moved
        // since the checkout started (ADR 0092 §5). The event was decoded
        // against the order schema, so a confirmation carries all of it.
        ...(outcome === 'confirmed'
          ? confirmedAnswerOf(
              event.data as Parameters<typeof confirmedAnswerOf>[0],
            )
          : {}),
      })
      .pipe(
        Effect.catchTags({
          FlowSignalRejected: () => Effect.void,
          FlowNotFound: () =>
            engine.status(order.groupId as string).pipe(
              Effect.matchEffect({
                onFailure: () => notParkedYet,
                onSuccess: status =>
                  ENDED.has(status.state) ? Effect.void : notParkedYet,
              }),
            ),
        }),
      );
  });
});
