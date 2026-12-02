import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  type CourierPending,
  simulatedCourierTracking,
  sinceOf,
} from './courier-tracking.js';

const parcel = (id: string, since: string, status: CourierPending) => ({
  organizationId: 'org-1',
  shippingOrderId: id,
  status,
  courierKey: 'other',
  trackingNumber: `G-${id}`,
  since: new Date(since),
});

describe('simulatedCourierTracking', () => {
  it('moves every parcel whose delay ran out one step, at the moment it did', async () => {
    const tracking = simulatedCourierTracking(60_000);

    const reports = await Effect.runPromise(
      tracking.reports(
        [
          parcel('a', '2026-11-19T10:00:00.000Z', 'dispatched'),
          parcel('b', '2026-11-19T10:00:30.000Z', 'dispatched'),
          parcel('c', '2026-11-19T09:00:00.000Z', 'awaiting-pickup'),
          parcel('d', '2026-11-19T09:00:00.000Z', 'picked-up'),
        ],
        new Date('2026-11-19T10:01:00.000Z'),
      ),
    );

    expect(
      reports.map(report => [report.shippingOrderId, report.outcome]),
    ).toEqual([
      ['a', 'delivered'],
      ['c', 'picked-up'],
      ['d', 'received'],
    ]);
    expect(reports[0]).toEqual({
      organizationId: 'org-1',
      shippingOrderId: 'a',
      trackingNumber: 'G-a',
      outcome: 'delivered',
      at: new Date('2026-11-19T10:01:00.000Z'),
    });
  });
});

describe('sinceOf', () => {
  it('reads the stamp a pending status stood from, and nothing else', () => {
    const at = new Date('2026-11-19T10:00:00.000Z');
    expect(sinceOf({ status: 'dispatched', dispatchedAt: at })).toBe(at);
    expect(sinceOf({ status: 'awaiting-pickup', openedAt: at })).toBe(at);
    expect(sinceOf({ status: 'picked-up', pickedUpAt: at })).toBe(at);
    expect(sinceOf({ status: 'picked-up' })).toBeUndefined();
    expect(
      sinceOf({ status: 'delivered', deliveredAt: at } as never),
    ).toBeUndefined();
  });
});
