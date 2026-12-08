import { startPeriodic } from '@entifix/business';
import { applyCourierReports } from '@r10c/business-ts-shipping-order-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * One pass of the courier feed (ADR 0081 §11). Logged here, because this is
 * the fork site (ADR 0064). Never fails — the daemon around it must not end.
 */
export const pollCourierFeed = Effect.suspend(() =>
  applyCourierReports(new Date()),
).pipe(
  Effect.flatMap(applied =>
    applied > 0
      ? logSliceOutcome('Debug', 'applied courier reports', { applied })
      : Effect.void,
  ),
  Effect.catch(failure =>
    logSliceOutcome('Error', 'courier feed failed', {}, failure),
  ),
);

/**
 * Start the courier feed's daemon: once at boot, then on the interval, until
 * the service flushes. Each pass asks with a fresh `now`.
 */
export const startCourierFeed = (everyMs: number) =>
  startPeriodic({
    name: 'courier-feed',
    every: Duration.millis(everyMs),
    first: 'boot',
    phase: 'flush',
    pass: pollCourierFeed,
  });
