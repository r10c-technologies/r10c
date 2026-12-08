import { startPeriodic } from '@entifix/business';
import { SettlementRunStoreTag } from '@r10c/business-ts-settlement-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * Settle on an interval. A run states the period it actually covered, so
 * changing the cadence does not invalidate what came before; every failure is
 * logged, because an error that escaped `forever` would end the daemon
 * silently.
 */
/**
 * One settlement pass, logged here because this is the fork site (ADR 0064):
 * a period it settled, and a pass that failed by its code and category — never
 * its text. Never fails, so the daemon around it cannot end.
 */
export const settleOncePass = Effect.gen(function* () {
  const runs = yield* SettlementRunStoreTag;
  const outcome = yield* runs.settleOnce();
  if (outcome.kind === 'calculated') {
    yield* logSliceOutcome('Info', 'settled a period', {
      runId: outcome.runId,
      periodStart: outcome.periodStart,
      periodEnd: outcome.periodEnd,
      payouts: outcome.payouts,
      entries: outcome.entries,
    });
  }
}).pipe(
  Effect.catch(failure =>
    logSliceOutcome('Error', 'settlement sweep failed', {}, failure),
  ),
);

export const startSettlementSweep = (everyMs: number) =>
  startPeriodic({
    name: 'settlement-sweep',
    every: Duration.millis(everyMs),
    first: 'after-interval',
    phase: 'stop-intake',
    pass: settleOncePass,
  });
