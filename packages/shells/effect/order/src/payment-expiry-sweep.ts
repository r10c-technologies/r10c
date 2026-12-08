import { startPeriodic } from '@entifix/business';
import { expireOverduePayments } from '@r10c/business-ts-order-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * One pass of the payment-expiry sweep (ADR 0081 §4): every payment-link order
 * still waiting past its window is cancelled by one conditional write, which a
 * seller's confirmation landing first wins instead. Each cancellation is
 * announced as `order.cancelled`, which the checkout flow waiting on that
 * order hears and lets its stock go. Logged here, because this is the fork
 * site (ADR 0064). Never fails — the daemon around it must not end, and a
 * failed pass leaves its orders to the next one.
 */
export const sweepOverduePayments = Effect.gen(function* () {
  const expired = yield* expireOverduePayments(new Date());
  if (expired > 0) {
    yield* logSliceOutcome('Debug', 'expired unpaid link orders', {
      expired,
    });
  }
}).pipe(
  Effect.catch(failure =>
    logSliceOutcome('Error', 'payment expiry sweep failed', {}, failure),
  ),
);

/** The sweep, once at boot and then every `everyMs`. */
export const startPaymentExpirySweep = (everyMs: number) =>
  // `flush`, so it stops after the handlers have: an expiry racing a live
  // confirmation is decided at the store either way, but a write nobody
  // waits on should not outlive the process's drain.
  startPeriodic({
    name: 'payment-expiry-sweep',
    every: Duration.millis(everyMs),
    first: 'boot',
    phase: 'flush',
    pass: sweepOverduePayments,
  });
