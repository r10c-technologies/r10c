import { recordLabel } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { Agreement } from './agreement/index.js';
import { CommissionEntry } from './commission-entry/index.js';
import { SettlementRun } from './settlement-run/index.js';
import { VendorPayout } from './vendor-payout/index.js';

/**
 * What each settlement record is called on a screen (#785): never the noun and
 * a short id — "Acuerdo agreemen", "Liquidación f3a2b656" — which name nothing
 * a merchant knows.
 */
describe('a settlement record names itself', () => {
  it('an agreement and a payout by their vendor, resolved to its name', () => {
    for (const entity of [Agreement, VendorPayout]) {
      expect(
        recordLabel(entity, { id: 'agreement-1', vendorId: 'vendor-1' }),
      ).toMatchObject({
        kind: 'reference',
        entity: 'marketplace-vendor:published-vendor',
        id: 'vendor-1',
      });
    }
  });

  it('a commission entry by its order, resolved to its number', () => {
    expect(
      recordLabel(CommissionEntry, { id: 'entry-1', orderId: 'order-1' }),
    ).toMatchObject({
      kind: 'reference',
      entity: 'order-management:product-order',
      id: 'order-1',
    });
  });

  it('a run by its period, written with it', () => {
    const run = new SettlementRun(
      new Date('2026-11-16T00:00:00.000Z'),
      new Date('2026-11-30T23:59:59.999Z'),
    );
    run.id = 'f3a2b656-0000';
    expect(run.period).toBe('2026-11-16 – 2026-11-30');
    expect(recordLabel(SettlementRun, run)).toMatchObject({
      kind: 'value',
      value: '2026-11-16 – 2026-11-30',
    });
    expect(new SettlementRun().period).toBeUndefined();
    // Rebuilt from a stored run, it is the text the run was written with.
    run.period = '2026-11-01 – 2026-11-15';
    expect(run.period).toBe('2026-11-01 – 2026-11-15');
  });
});
