import { ShutdownRegistryTag } from '@entifix/business';
import {
  type Reconciliation,
  StockLedgerTag,
} from '@r10c/business-ts-stock-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Duration, Effect, Fiber, Metric, Ref } from 'effect';

import { stockCounterDrift } from './reconciliation-metrics.js';

type Drift = Reconciliation['drifts'][number];

/** One drift as a pass sees it: the same key on two passes is the same drift. */
const keyOf = ({ organizationId, offeringId, expected, actual }: Drift) =>
  [
    organizationId,
    offeringId,
    expected.onHand,
    expected.reserved,
    actual.onHand,
    actual.reserved,
  ].join(':');

/**
 * One reconciliation pass, logged here because this is the fork site
 * (ADR 0064). Report-only: it corrects nothing (ADR 0010).
 *
 * A drift counts once the **next** pass finds it unchanged. The reads are
 * unclaimed, so a hold taken between reading the counters and reading the
 * holds shows as a drift for one pass; a real one is still there a pass later.
 * Each confirmed drift is logged and the gauge set to how many there are —
 * zero when none, so a healthy store reports a value rather than no data.
 * Never fails: the daemon around it must not end.
 */
export const reconcileStock = (seen: Ref.Ref<ReadonlySet<string>>) =>
  Effect.gen(function* () {
    const ledger = yield* StockLedgerTag;
    const { drifts } = yield* ledger.reconcile();
    const before = yield* Ref.get(seen);
    const confirmed = drifts.filter(drift => before.has(keyOf(drift)));
    yield* Ref.set(seen, new Set(drifts.map(keyOf)));
    for (const { organizationId, offeringId, expected, actual } of confirmed) {
      yield* logSliceOutcome('Warn', 'stock counter drift', {
        organizationId,
        offeringId,
        expectedOnHand: expected.onHand,
        expectedReserved: expected.reserved,
        actualOnHand: actual.onHand,
        actualReserved: actual.reserved,
      });
    }
    yield* Metric.update(stockCounterDrift, confirmed.length);
  }).pipe(
    Effect.catch(failure =>
      logSliceOutcome('Error', 'stock reconciliation failed', {}, failure),
    ),
  );

/**
 * The reconciliation daemon, every `stock.reconcileIntervalMs`: ADR 0010 calls
 * reconciling the counters with the ledger not optional, and this is what
 * runs it.
 */
export const startReconciliationSweep = (intervalMs: number) =>
  Effect.gen(function* () {
    const ledger = yield* StockLedgerTag;
    const shutdown = yield* ShutdownRegistryTag;
    const seen = yield* Ref.make<ReadonlySet<string>>(new Set());

    const daemon = yield* Effect.forkDetach(
      reconcileStock(seen).pipe(
        Effect.provideService(StockLedgerTag, ledger),
        Effect.delay(Duration.millis(intervalMs)),
        Effect.forever,
      ),
    );

    yield* shutdown.register({
      name: 'stock-reconciliation',
      phase: 'flush',
      run: Fiber.interrupt(daemon),
    });
  });
