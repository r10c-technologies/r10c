import type { StoreFailure } from '@entifix/core';
import { Context, Effect } from 'effect';

/**
 * The statuses a courier still has something to report on: a parcel out for
 * delivery, a return waiting to be collected, and one collected on its way
 * back (ADR 0090 §4).
 */
export const COURIER_PENDING = [
  'dispatched',
  'awaiting-pickup',
  'picked-up',
] as const;
export type CourierPending = (typeof COURIER_PENDING)[number];

/** What a courier reports each pending status moved to. */
export const OUTCOME_FOR: Readonly<
  Record<CourierPending, CourierReport['outcome']>
> = {
  dispatched: 'delivered',
  'awaiting-pickup': 'picked-up',
  'picked-up': 'received',
};

/** The stamp each pending status stood from, which a courier's delay counts from. */
export const SINCE_OF = {
  dispatched: 'dispatchedAt',
  'awaiting-pickup': 'openedAt',
  'picked-up': 'pickedUpAt',
} as const satisfies Record<CourierPending, string>;

/**
 * When a shipment reached a status a courier still reports on, or
 * `undefined` when it stands anywhere else — or has no stamp to count from.
 */
export const sinceOf = (order: {
  readonly status: string;
  readonly dispatchedAt?: Date;
  readonly openedAt?: Date;
  readonly pickedUpAt?: Date;
}): Date | undefined =>
  (COURIER_PENDING as readonly string[]).includes(order.status)
    ? order[SINCE_OF[order.status as CourierPending]]
    : undefined;

/** The move a courier's report is applied through: the one a vendor makes. */
export const MOVE_FOR = {
  delivered: 'record-delivery',
  'picked-up': 'record-pickup',
  received: 'record-receipt',
} as const;

/** A parcel a courier has yet to report on, and since when it has stood. */
export interface ParcelInTransit {
  readonly organizationId: string;
  readonly shippingOrderId: string;
  readonly status: CourierPending;
  readonly courierKey: string;
  /** Empty for a pickup: a return is collected before it carries a guide. */
  readonly trackingNumber: string;
  /** When it reached {@link status}: dispatched, opened or collected. */
  readonly since: Date;
}

/**
 * What a courier says about one parcel, in the shape a real integration
 * answers — its tracking number, what happened and when. A delivery, and a
 * return collected and received, are reported here; a refusal and a refused
 * parcel's return are a person's to record, because each one moves money or
 * stock (ADR 0070, ADR 0090 §4).
 */
export interface CourierReport {
  readonly organizationId: string;
  readonly shippingOrderId: string;
  readonly trackingNumber: string;
  readonly outcome: 'delivered' | 'picked-up' | 'received';
  readonly at: Date;
}

/**
 * A courier's tracking feed (ADR 0081 §11). Asked about the parcels in
 * transit, it answers the reports it has for them. The lab's adapter is a
 * simulator; a real courier's is a poll or a webhook behind the same shape. A
 * report is applied through the very move a vendor makes, `record-delivery`,
 * so the person's report stays the real path and this one only saves them a
 * click.
 */
export interface CourierTracking {
  readonly reports: (
    parcels: readonly ParcelInTransit[],
    now: Date,
  ) => Effect.Effect<readonly CourierReport[], StoreFailure>;
}

export class CourierTrackingTag extends Context.Service<
  CourierTrackingTag,
  CourierTracking
>()('CourierTrackingTag') {}

/**
 * The lab's courier: every parcel standing for at least `delayMs` moves one
 * step — delivered, collected, received — at the moment its delay ran out.
 * Deterministic, so a live pass knows when to look, and it never refuses a
 * parcel: a refusal is a person's act.
 */
export const simulatedCourierTracking = (delayMs: number): CourierTracking => ({
  reports: (parcels, now) =>
    Effect.succeed(
      parcels
        .filter(parcel => parcel.since.getTime() + delayMs <= now.getTime())
        .map(parcel => ({
          organizationId: parcel.organizationId,
          shippingOrderId: parcel.shippingOrderId,
          trackingNumber: parcel.trackingNumber,
          outcome: OUTCOME_FOR[parcel.status],
          at: new Date(parcel.since.getTime() + delayMs),
        })),
    ),
});
