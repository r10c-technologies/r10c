import { queueNameFor } from '@entifix/amqp/transactions';
import { EventBusTag, type Subscription } from '@entifix/transactions';
import {
  PAYMENT_CAPTURED,
  PAYMENT_REFUNDED,
} from '@r10c/business-ts-payment-contracts';
import {
  foldCancellation,
  foldCapture,
  foldConfirmedOrder,
  foldPlacedOrder,
  foldRefund,
  type FoldReport,
  foldReturn,
  SaleJoinTag,
} from '@r10c/business-ts-settlement-management';
import { logSliceOutcome } from '@r10c/shells-effect-service';
import { Effect } from 'effect';

/** Redeliveries before a message this slice cannot fold is quarantined. */
const MAX_ATTEMPTS = 5;

const subscription = (pattern: string): Subscription => ({
  slice: 'settlement',
  pattern,
  // `work`: each message must fold exactly once whichever replica receives it.
  mode: 'work',
  maxAttempts: MAX_ATTEMPTS,
});

/**
 * What a fold did, logged at the consumer — the one fork site the fold runs
 * under (ADR 0064). A vendor sold for with no agreement is an error: a sale
 * nobody can price until someone writes the terms.
 */
export const logFoldReport = (report: FoldReport): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { event, orderId, outcome, unpriced } = report;
    if (unpriced.length > 0) {
      yield* logSliceOutcome(
        'Error',
        'sold for a vendor with no agreement on file',
        { event, orderId, vendors: unpriced },
      );
    }
    if (outcome.kind === 'duplicate') {
      yield* logSliceOutcome('Debug', 'settlement fold', {
        outcome: 'alreadyApplied',
        event,
        orderId,
      });
      return;
    }
    if (outcome.kind === 'voided') {
      yield* logSliceOutcome('Info', 'settlement fold', {
        outcome: 'voided',
        event,
        orderId,
      });
      return;
    }
    if (outcome.kind === 'waiting') {
      yield* logSliceOutcome('Debug', 'settlement fold', {
        outcome: 'awaitingPair',
        event,
        orderId,
      });
      return;
    }
    if (outcome.folded > 0) {
      yield* logSliceOutcome('Info', 'settlement fold', {
        outcome: 'folded',
        event,
        orderId,
        entries: outcome.folded,
      });
    }
    if (outcome.reversed > 0) {
      yield* logSliceOutcome('Info', 'settlement fold', {
        outcome: 'reversed',
        event,
        orderId,
        entries: outcome.reversed,
      });
    }
  });

/**
 * The six messages the commission ledger folds: two pairs — the sale
 * (`order.placed`, or for a payment-link order `order.payment-confirmed`,
 * + `payment.captured`) and its reversal (`order.cancelled`
 * + `payment.refunded`), no member of either sufficient alone, which is why
 * the folds join on the order id rather than writing per message (ADR 0057,
 * 0058 §9) — and `order.returned`, which carries a return's own share and
 * reverses it once the sale is folded (ADR 0089 §4). A refused capture announces nothing: it compensates the
 * flow and deletes the order, so there is nothing to settle (ADR 0068).
 */
export const startSettlementFold = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  // Resolved once, at boot: a handler runs with nothing left to provide.
  const join = yield* SaleJoinTag;
  for (const [pattern, fold] of [
    ['order.placed', foldPlacedOrder],
    // A payment-link order's sale half: the order as confirmed (ADR 0092 §5).
    ['order.payment-confirmed', foldConfirmedOrder],
    [PAYMENT_CAPTURED, foldCapture],
    ['order.cancelled', foldCancellation],
    [PAYMENT_REFUNDED, foldRefund],
    ['order.returned', foldReturn],
  ] as const) {
    const consumes = subscription(pattern);
    const consumer = queueNameFor(consumes);
    yield* bus.subscribe(consumes, event =>
      fold(consumer, event).pipe(
        Effect.flatMap(reports =>
          Effect.forEach(reports, logFoldReport, { discard: true }),
        ),
        Effect.provideService(SaleJoinTag, join),
        Effect.withSpan(`settlement.${pattern}`),
      ),
    );
  }
});
