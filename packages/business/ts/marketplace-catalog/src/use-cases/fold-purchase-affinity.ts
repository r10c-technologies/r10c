import type { DomainEvent } from '@entifix/core';
import { readOrderOfferings } from '@r10c/business-ts-order-contracts';
import { Effect } from 'effect';

import {
  AffinityMinOrdersTag,
  type CancelledFold,
  COMPANIONS_LIMIT,
  pairsOf,
  type PlacedFold,
  PurchaseAffinityTag,
} from '../ports/purchase-affinity';

/**
 * What one fold did, for the slice shell to log at its consumer: the use case
 * answers and never logs (ADR 0064). `single` is an order of one offering,
 * which holds no pair and writes nothing — the same on placement and on
 * cancellation, because both carry the same lines.
 */
export interface AffinityReport {
  readonly event: string;
  readonly orderId: string;
  readonly outcome: PlacedFold | CancelledFold | 'single';
}

/** `order.placed`: count each pair the order holds (ADR 0087 §4). */
export const foldPlacedOrder = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const order = yield* readOrderOfferings(event.data);
    if (pairsOf(order.offeringIds).length === 0)
      return {
        event: event.name,
        orderId: order.orderId,
        outcome: 'single',
      } satisfies AffinityReport;
    const affinity = yield* PurchaseAffinityTag;
    const outcome = yield* affinity.placed(
      { consumer, eventId: event.id },
      order,
    );
    return {
      event: event.name,
      orderId: order.orderId,
      outcome,
    } satisfies AffinityReport;
  });

/** `order.cancelled`: take back what its placement counted (ADR 0087 §4). */
export const foldCancelledOrder = (consumer: string, event: DomainEvent) =>
  Effect.gen(function* () {
    const order = yield* readOrderOfferings(event.data);
    if (pairsOf(order.offeringIds).length === 0)
      return {
        event: event.name,
        orderId: order.orderId,
        outcome: 'single',
      } satisfies AffinityReport;
    const affinity = yield* PurchaseAffinityTag;
    const outcome = yield* affinity.cancelled(
      { consumer, eventId: event.id },
      order,
    );
    return {
      event: event.name,
      orderId: order.orderId,
      outcome,
    } satisfies AffinityReport;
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
