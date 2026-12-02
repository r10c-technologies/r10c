import {
  EntityRepositoryFactoryTag,
  ShutdownRegistryTag,
} from '@entifix/business';
import {
  CustomerLedgerTag,
  ReceivablesDialsTag,
  StatementMailerTag,
  sweepReceivables,
  VendorNamesTag,
} from '@r10c/business-ts-sales-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect, Fiber, Schedule } from 'effect';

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

/** Fork the pass on `intervalMs`, once at boot and then on the interval. */
export const startReceivablesSweep = (intervalMs: number) =>
  Effect.gen(function* () {
    const ledger = yield* CustomerLedgerTag;
    const dials = yield* ReceivablesDialsTag;
    const mailer = yield* StatementMailerTag;
    const names = yield* VendorNamesTag;
    const repositories = yield* EntityRepositoryFactoryTag;
    const shutdown = yield* ShutdownRegistryTag;

    const passOnce = sweepReceivablesOnce.pipe(
      Effect.provideService(CustomerLedgerTag, ledger),
      Effect.provideService(ReceivablesDialsTag, dials),
      Effect.provideService(StatementMailerTag, mailer),
      Effect.provideService(VendorNamesTag, names),
      Effect.provideService(EntityRepositoryFactoryTag, repositories),
    );

    const daemon = yield* Effect.forkDetach(
      passOnce.pipe(
        Effect.repeat(Schedule.spaced(Duration.millis(intervalMs))),
      ),
    );

    // `flush`, so it stops after the handlers have.
    yield* shutdown.register({
      name: 'receivables-sweep',
      phase: 'flush',
      run: Fiber.interrupt(daemon),
    });
  });
