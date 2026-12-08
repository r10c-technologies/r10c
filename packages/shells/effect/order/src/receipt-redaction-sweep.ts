import { startPeriodic } from '@entifix/business';
import { redactEndedReceipts } from '@r10c/business-ts-order-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * One pass of the buyer-contact retention sweep (ADR 0076 §4): every group
 * whose receipt window has ended and whose orders are all fulfilled or
 * cancelled loses the buyer's contact, and its orders their payment receipt
 * files (ADR 0081 §9). Logged here, because this is the fork
 * site (ADR 0064). Never fails — the daemon around it must not end, and a
 * failed pass leaves its groups to the next one.
 */
export const sweepEndedReceipts = Effect.gen(function* () {
  const redacted = yield* redactEndedReceipts(new Date());
  if (redacted > 0) {
    yield* logSliceOutcome('Debug', 'removed buyer contacts', { redacted });
  }
}).pipe(
  Effect.catch(failure =>
    logSliceOutcome('Error', 'buyer contact sweep failed', {}, failure),
  ),
);

export const startReceiptRedactionSweep = (everyMs: number) =>
  // Once at boot, then on the interval: a service restarted more often than
  // the interval would otherwise never sweep at all. `flush`, so a redaction
  // never races a live write to the same group.
  startPeriodic({
    name: 'receipt-redaction-sweep',
    every: Duration.millis(everyMs),
    first: 'boot',
    phase: 'flush',
    pass: sweepEndedReceipts,
  });
