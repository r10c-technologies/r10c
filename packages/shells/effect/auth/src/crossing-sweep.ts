import { startPeriodic } from '@entifix/business';
import { expireCrossings } from '@r10c/business-ts-authn';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect } from 'effect';

/**
 * One pass: every open crossing past its end is stamped ended by `expiry`
 * (ADR 0012). The session itself already died at its own ceiling, which is
 * the crossing's; this keeps the record honest about it, so a shop's access
 * log never shows somebody still inside who left an hour ago.
 */
export const crossingSweepPass = Effect.suspend(() =>
  expireCrossings(new Date()),
).pipe(
  Effect.tap(closed =>
    closed > 0
      ? logSliceOutcome('Info', 'closed expired crossings', { closed })
      : Effect.void,
  ),
  Effect.catch(failure =>
    logSliceOutcome('Error', 'closing expired crossings failed', {}, failure),
  ),
  Effect.asVoid,
);

/** Run a pass at boot, then every interval; stopped at intake on shutdown. */
export const startCrossingSweep = (everyMs: number) =>
  startPeriodic({
    name: 'crossing-sweep',
    every: Duration.millis(everyMs),
    first: 'blocking-boot',
    phase: 'stop-intake',
    pass: crossingSweepPass,
  });
