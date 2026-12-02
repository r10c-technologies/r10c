import type { DomainEvent } from '@entifix/core';
import {
  type PlacedOrder,
  readCancelledOrder,
  readPlacedOrder,
  readReturnedOrder,
} from '@r10c/business-ts-order-contracts';
import { readPaymentOutcome } from '@r10c/business-ts-payment-contracts';
import { confirmedBySeller } from '@r10c/business-ts-sales-vocabulary';
import { Effect } from 'effect';

import { type FoldOutcome, SaleJoinTag } from '../ports/settlement-ports';
import { commissionsForOrder } from '../values/commission';

/**
 * What one fold did, for the slice shell to log at its consumer: the use case
 * answers and never logs (ADR 0064). `unpriced` names the vendors a placed
 * order sold for with no agreement on file — always empty for the other three
 * messages.
 */
export interface FoldReport {
  readonly event: string;
  readonly orderId: string;
  readonly outcome: FoldOutcome;
  readonly unpriced: readonly string[];
}

const report = (
  event: DomainEvent,
  orderId: string,
  outcome: FoldOutcome,
  unpriced: readonly string[] = [],
): FoldReport => ({ event: event.name, orderId, outcome, unpriced });

/**
 * Each vendor once. ⚠️ `indexOf`, never `[...new Set(…)]`: the packages
 * compile with swc's `loose` spread, which spreads a `Set` as its iterator's
 * internals — and an `$in` over those matched nothing, so every vendor read as
 * having no agreement on file.
 */
const vendorsOf = (lines: readonly { readonly vendorId: string }[]) =>
  lines
    .map(line => line.vendorId)
    .filter((vendorId, index, all) => all.indexOf(vendorId) === index);

/**
 * `order.placed`: price each vendor's lines through the agreement in force.
 *
 * ⚠️ A vendor with no agreement is **reported, not priced**: guessing a
 * default rate would invent a commercial term nobody negotiated. The sale still joins,
 * so a capture is not left waiting for a pricing that will never come.
 *
 * ⚠️ **A payment-link order is priced when its payment is confirmed, not
 * when it is placed** (ADR 0092 §5): a seller's adjustment may rewrite its
 * lines in between, and the capture that follows carries the adjusted total.
 * Its placement contributes nothing; `order.payment-confirmed` is its half.
 */
export const foldPlacedOrder = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const order = yield* readPlacedOrder(event.data);
    if (confirmedBySeller(order.paymentMethod))
      return [report(event, order.orderId, { kind: 'waiting' })];
    return yield* priceSale(consumer, event, order);
  });

/**
 * `order.payment-confirmed`: a payment-link order's sale half — the order as
 * the seller confirmed it, lines and all (ADR 0092 §5).
 */
export const foldConfirmedOrder = (consumer: string, event: DomainEvent) =>
  Effect.flatMap(readPlacedOrder(event.data), order =>
    priceSale(consumer, event, order),
  );

/** Price each vendor's lines and contribute them as the order's sale half. */
const priceSale = (consumer: string, event: DomainEvent, order: PlacedOrder) =>
  Effect.gen(function* () {
    const join = yield* SaleJoinTag;
    const agreements = yield* join.agreementsFor(vendorsOf(order.lines));
    const { commissions, unpriced } = yield* commissionsForOrder({
      lines: order.lines,
      ...(order.channelType === undefined
        ? {}
        : { channelType: order.channelType }),
      agreements,
    });
    const outcome = yield* join.contribute(
      { consumer, eventId: event.id },
      order.orderId,
      {
        commissions,
        unpriced,
        paymentMethod: order.paymentMethod,
        ...(order.channelType === undefined
          ? {}
          : { channelType: order.channelType }),
      },
    );
    return [report(event, order.orderId, outcome, unpriced)];
  });

/**
 * Fold a capture into the join of every order it paid for: one contribution
 * per allocation, each claimed on `<eventId>#<orderId>` so a redelivery — or a
 * retry after one order's fold failed — folds each order exactly once.
 */
export const foldCapture = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const join = yield* SaleJoinTag;
    const payment = yield* readPaymentOutcome(event.data);
    const reports: FoldReport[] = [];
    // Who holds the money is the placement's to say — it carries the tender
    // and the channel; a capture carries neither for a counter sale.
    for (const { orderId, amount } of payment.allocations) {
      const outcome = yield* join.contribute(
        { consumer, eventId: `${event.id}#${orderId}` },
        orderId,
        { decidedAt: payment.decidedAt, captured: amount },
      );
      reports.push(report(event, orderId, outcome));
    }
    return reports;
  });

export const foldCancellation = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const join = yield* SaleJoinTag;
    const order = yield* readCancelledOrder(event.data);
    const outcome = yield* join.contribute(
      { consumer, eventId: event.id },
      order.orderId,
      { cancelledAt: event.at },
    );
    return [report(event, order.orderId, outcome)];
  });

/**
 * `payment.refunded`: the money went back — the other half. The reversal's
 * amounts are mirrored from the ledger, never re-priced from the cancelled
 * order, so terms renegotiated since the sale still leave a pair that cancels.
 */
export const foldRefund = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const join = yield* SaleJoinTag;
    const payment = yield* readPaymentOutcome(event.data);
    // A return's money is reversed by `order.returned`, which carries the
    // return's own share; folding its refund here would overwrite the
    // cancellation half of the join with it (ADR 0089 §4).
    if (payment.refundCause === 'return') return [];
    // A refund gives money back for exactly one order, all of it or a part.
    const { orderId, amount } = payment.allocations[0] as {
      readonly orderId: string;
      readonly amount: number;
    };
    const outcome = yield* join.contribute(
      { consumer, eventId: event.id },
      orderId,
      { refundedAt: payment.decidedAt, refunded: amount },
    );
    return [report(event, orderId, outcome)];
  });

/**
 * `order.returned`: goods came back and their money went back (ADR 0089 §4).
 * Reverses the return's share of the sale's commission, mirrored from the
 * ledger like a cancellation's, and keyed on the return — so a redelivery,
 * or a second return of the same order, reverses each return once.
 */
export const foldReturn = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const join = yield* SaleJoinTag;
    const returned = yield* readReturnedOrder(event.data);
    const outcome = yield* join.contribute(
      { consumer, eventId: event.id },
      returned.orderId,
      {
        returnId: returned.returnId,
        returnedAt: event.at,
        returned: returned.amount,
      },
    );
    return [report(event, returned.orderId, outcome)];
  });
