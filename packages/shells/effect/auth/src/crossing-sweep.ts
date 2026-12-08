import { ShutdownRegistryTag } from '@entifix/business';
import { expireCrossings } from '@r10c/business-ts-authn';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Context, Duration, Effect, Fiber } from 'effect';

/** How often open crossings past their end are closed. */
export class CrossingSweepIntervalMs extends Context.Service<
  CrossingSweepIntervalMs,
  number
>()('CrossingSweepIntervalMs') {}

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
export const startCrossingSweep = Effect.gen(function* () {
  const intervalMs = yield* CrossingSweepIntervalMs;
  const shutdown = yield* ShutdownRegistryTag;
  yield* crossingSweepPass;
  const daemon = yield* Effect.forkDetach(
    crossingSweepPass.pipe(
      Effect.delay(Duration.millis(intervalMs)),
      Effect.forever,
    ),
  );
  yield* shutdown.register({
    name: 'crossing-sweep',
    phase: 'stop-intake',
    run: Fiber.interrupt(daemon),
  });
});
