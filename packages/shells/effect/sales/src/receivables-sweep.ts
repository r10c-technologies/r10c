import { startPeriodic } from '@entifix/business';
import { sweepReceivables } from '@r10c/business-ts-sales-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * One receivables pass (ADR 0091 §6): each closed month's interest and each
 * reminder due, over every account that owes. Logged here, because this is
 * the fork site (ADR 0064): each account it could not review, and a pass that
 * could not run at all. Never fails — the daemon around it must not end, and
 * what a pass missed the next one finds.
 */
export const sweepReceivablesOnce = Effect.gen(function* () {
  const pass = yield* sweepReceivables(new Date());
  for (const { organizationId, customerId, failure } of pass.failed) {
    yield* logSliceOutcome(
      'Error',
      'reviewing a customer account failed',
      { organizationId, customerId },
      failure,
    );
  }
  if (pass.interestPosted > 0 || pass.reminded > 0) {
    yield* logSliceOutcome('Debug', 'receivables reviewed', {
      reviewed: pass.reviewed,
      interestPosted: pass.interestPosted,
      reminded: pass.reminded,
    });
  }
}).pipe(
  Effect.catch(failure =>
    logSliceOutcome('Error', 'receivables sweep failed', {}, failure),
  ),
);

/** The pass, once at boot and then every `everyMs`. */
export const startReceivablesSweep = (everyMs: number) =>
  startPeriodic({
    name: 'receivables-sweep',
    every: Duration.millis(everyMs),
    first: 'boot',
    phase: 'flush',
    pass: sweepReceivablesOnce,
  });
