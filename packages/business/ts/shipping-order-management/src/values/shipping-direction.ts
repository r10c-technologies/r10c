import type { EnumTone } from '@entifix/core';

import type { ShippingStatus } from './shipping-status';

/**
 * Which way a shipment goes: to the buyer, or back from them
 * ([ADR 0090](../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) §4).
 */
export const ShippingDirections = ['outbound', 'return'] as const;
export type ShippingDirection = (typeof ShippingDirections)[number];

export const ShippingDirectionTones = {
  return: 'info',
} as const satisfies Readonly<Partial<Record<ShippingDirection, EnumTone>>>;

/** A return shipment's id: one per return, beside its order's own. */
export const pickupIdOf = (returnId: string): string => `return-${returnId}`;

/** Where a shipment opens: a delivery awaits dispatch, a return its pickup. */
export const openingStatusOf = (order: {
  readonly direction: ShippingDirection;
}): ShippingStatus =>
  order.direction === 'return' ? 'awaiting-pickup' : 'awaiting-dispatch';
