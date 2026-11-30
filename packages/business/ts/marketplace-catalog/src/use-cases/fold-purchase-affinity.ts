import type { DomainEvent } from '@entifix/core';
import { readOrderOfferings } from '@r10c/business-ts-order-contracts';
import { readPaymentOutcome } from '@r10c/business-ts-payment-contracts';
import { Effect } from 'effect';

import {
  AffinityMinOrdersTag,
  type CancelledFold,
  COMPANIONS_LIMIT,
  type PaidFold,
  type PlacedFold,
  PurchaseAffinityTag,
} from '../ports/purchase-affinity';

/**
 * What one fold did, for the slice shell to log at its consumer: the use case
 * answers and never logs (ADR 0064).
 */
export interface AffinityReport {
  readonly event: string;
  readonly orderId: string;
  readonly outcome: PlacedFold | PaidFold | CancelledFold;
}

/**
 * `order.placed`: record the order's lines, counted once it is paid
 * (ADR 0087 §4). A checkout placed its order before its pivot, so a placement
 * alone is no sale: one that failed later deleted it and announced nothing.
 */
export const foldPlacedOrder = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const order = yield* readOrderOfferings(event.data);
    const affinity = yield* PurchaseAffinityTag;
    const outcome = yield* affinity.placed(
      { consumer, eventId: event.id },
      order,
    );
    return [
      { event: event.name, orderId: order.orderId, outcome },
    ] satisfies AffinityReport[];
  });

/**
 * `payment.captured`: each order the capture paid for, claimed on
 * `<eventId>#<orderId>` so a redelivery — or a retry after one order's fold
 * failed — folds each order exactly once, as settlement does (ADR 0057).
 * A cash-on-delivery order is paid when its cash is collected.
 */
export const foldCapture = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const payment = yield* readPaymentOutcome(event.data);
    const affinity = yield* PurchaseAffinityTag;
    const reports: AffinityReport[] = [];
    for (const { orderId } of payment.allocations)
      reports.push({
        event: event.name,
        orderId,
        outcome: yield* affinity.paid(
          { consumer, eventId: `${event.id}#${orderId}` },
          orderId,
        ),
      });
    return reports;
  });

/**
 * `order.payment-confirmed`: the seller confirmed a payment made off the
 * platform (ADR 0081 §4) — the order is paid.
 */
export const foldPaymentConfirmed = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const { orderId } = yield* readOrderOfferings(event.data);
    const affinity = yield* PurchaseAffinityTag;
    const outcome = yield* affinity.paid(
      { consumer, eventId: event.id },
      orderId,
    );
    return [{ event: event.name, orderId, outcome }] satisfies AffinityReport[];
  });

/** `order.cancelled`: take back what its payment counted (ADR 0087 §4). */
export const foldCancelledOrder = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const { orderId } = yield* readOrderOfferings(event.data);
    const affinity = yield* PurchaseAffinityTag;
    const outcome = yield* affinity.cancelled(
      { consumer, eventId: event.id },
      orderId,
    );
    return [{ event: event.name, orderId, outcome }] satisfies AffinityReport[];
  });

/**
 * What orders taught goes with `offeringId`: the companions above the
 * configured threshold, most often first, as ids — a count never leaves the
 * store (ADR 0087 §5).
 */
export const learnedCompanions = (offeringId: string) =>
  Effect.gen(function* () {
    const affinity = yield* PurchaseAffinityTag;
    const minOrders = yield* AffinityMinOrdersTag;
    return yield* affinity.companionsOf(offeringId, {
      minOrders,
      limit: COMPANIONS_LIMIT,
    });
  });
