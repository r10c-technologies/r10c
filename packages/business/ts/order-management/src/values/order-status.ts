import type { EnumTone } from '@entifix/core';

/**
 * Where one vendor's order is in its life.
 *
 * `pending` → `paid` when a card capture lands, or `pending` → `confirmed` at a
 * cash-on-delivery checkout's commit point; a payment-link order goes
 * `pending` → `awaiting-payment` at its commit point and waits there until the
 * seller confirms it `paid` or its window lapses it `cancelled` (ADR 0081 §4); a paid order is `confirmed` once its
 * checkout commits. From `confirmed` it is `dispatched` with its shipment, then
 * `fulfilled` on delivery — or `cancelled` when the parcel is refused or
 * returned. `cancelled` is reachable before dispatch only through `cancelling`.
 *
 * ⚠️ **`cancelling` is a claim, not a phase.** The conditional write into it is
 * what stops two cancels running at once — the semantic lock a compensatable
 * step takes so a second flow can see the first holding the record. A stranded
 * cancellation therefore leaves the order visibly `cancelling` rather than
 * silently wrong, which is the state a sweep or a person can act on
 * ([ADR 0058](../../../../../docs/adr/0058-the-order-after-payment.md) §3).
 *
 * A `fulfilled` order takes goods back by a **return** of its own (ADR 0089):
 * part of it makes the order `partially-returned`, all of it `returned`.
 * Neither is a phase a cancellation reaches — the money of a return goes back
 * by its share, and the sale it came from stands.
 *
 * ⚠️ **`pending` is not cancellable.** A `pending` order is a checkout still in
 * flight or a flow that stranded, and undoing one is the coordinator's job — a
 * second actor cancelling underneath it would race the compensation already on
 * its way. A `dispatched` order is not either: the goods are with a courier,
 * and only a refusal or a return closes it
 * ([ADR 0070](../../../../../docs/adr/0070-fulfilment-and-cash-on-delivery.md)).
 */
export const OrderStatuses = [
  'pending',
  'awaiting-payment',
  'paid',
  'confirmed',
  'cancelling',
  'dispatched',
  'fulfilled',
  'partially-returned',
  'returned',
  'cancelled',
] as const;

export type OrderStatus = (typeof OrderStatuses)[number];

/**
 * A status read at a glance: an order waiting on something warns, a closed one
 * reads as done or as undone, and one moving along is information. A value with no tone reads neutral.
 */
export const OrderStatusTones = {
  pending: 'warning',
  'awaiting-payment': 'warning',
  paid: 'info',
  confirmed: 'info',
  cancelling: 'warning',
  dispatched: 'info',
  fulfilled: 'success',
  'partially-returned': 'info',
  returned: 'neutral',
  cancelled: 'danger',
} as const satisfies Readonly<Partial<Record<OrderStatus, EnumTone>>>;

/** Narrow an unknown value to an order status. */
export const isOrderStatus = (value: unknown): value is OrderStatus =>
  typeof value === 'string' &&
  (OrderStatuses as readonly string[]).includes(value);
