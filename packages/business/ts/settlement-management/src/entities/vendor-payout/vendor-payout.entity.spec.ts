import {
  describeEntityColumns,
  deserializeSingleEntity,
  serializeEntity,
} from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { VendorPayout } from './vendor-payout.entity.js';

describe('VendorPayout', () => {
  it('serializes what one vendor is owed for one run', () => {
    const payout = new VendorPayout('run-1', 'vendor-1', 4200, 'EUR');
    payout.id = 'pay-1';

    expect(serializeEntity(VendorPayout, payout)).toEqual({
      id: 'pay-1',
      runId: 'run-1',
      vendorId: 'vendor-1',
      amount: 4200,
      currency: 'EUR',
      status: 'pending',
      transferReference: '',
      nettedIntoRunId: '',
    });
  });

  it('rebuilds itself from a stored record', async () => {
    const payout = await Effect.runPromise(
      deserializeSingleEntity(VendorPayout, {
        id: 'pay-2',
        runId: 'run-2',
        vendorId: 'vendor-2',
        amount: 99,
        currency: 'USD',
      }),
    );

    expect(payout?.runId).toBe('run-2');
    expect(payout?.amount).toBe(99);
  });

  it('starts at zero owed', () => {
    const payout = new VendorPayout();

    expect(payout.runId).toBe('');
    expect(payout.vendorId).toBe('');
    expect(payout.amount).toBe(0);
    expect(payout.currency).toBe('');
  });

  it('accepts the setters a repository writes back through', () => {
    const payout = new VendorPayout();
    payout.runId = 'run-3';
    payout.vendorId = 'vendor-3';
    payout.amount = 1500;
    payout.currency = 'GBP';

    expect(payout.runId).toBe('run-3');
    expect(payout.vendorId).toBe('vendor-3');
    expect(payout.amount).toBe(1500);
    expect(payout.currency).toBe('GBP');
  });

  it('belongs to a run rather than carrying its own date range', () => {
    // "Everything in the March run" is then one query, and a re-run cannot
    // half-replace a period.
    const names = describeEntityColumns(VendorPayout).map(
      column => column.name,
    );

    expect(names).toEqual([
      'id',
      'runId',
      'vendorId',
      'amount',
      'currency',
      'status',
      'transferReference',
      'disbursedAt',
      'nettedIntoRunId',
    ]);
    expect(names).not.toContain('periodStart');
  });

  it('is findable by run and by vendor, the two ways a payout is looked up', () => {
    const filterable = describeEntityColumns(VendorPayout)
      .filter(column => column.filterable)
      .map(column => column.name);

    expect(filterable).toContain('runId');
    expect(filterable).toContain('vendorId');
  });

  it('can name one of its own records', () => {
    // A record search source refuses a label member that is not simultaneously
    // a string, filterable and sortable, and it throws at module load. `runId`
    // names a batch rather than a payout, and the rest are numbers.
    const vendorId = describeEntityColumns(VendorPayout).find(
      column => column.name === 'vendorId',
    );

    expect(vendorId?.type).toBe('string');
    expect(vendorId?.sortable).toBe(true);
    expect(vendorId?.filterable).toBe(true);
  });

  it('reads its amounts as money in minor units of its own currency', () => {
    // Every amount in the fleet is stored in minor units. Without `money`, a
    // generated table prints 5499 where a person reads Q54.99.
    const columns = describeEntityColumns(VendorPayout);
    for (const name of ['amount']) {
      expect(columns.find(column => column.name === name)?.money).toEqual({
        unit: 'minor',
        currencyMember: 'currency',
      });
    }
  });

  it('holds where it is in its life, written by a run or a disbursement', () => {
    const payout = new VendorPayout();
    const at = new Date('2026-03-02T10:00:00.000Z');
    payout.status = 'disbursed';
    payout.transferReference = 'TRF-1';
    payout.disbursedAt = at;
    payout.nettedIntoRunId = 'run-9';

    expect([
      payout.status,
      payout.transferReference,
      payout.disbursedAt,
      payout.nettedIntoRunId,
    ]).toEqual(['disbursed', 'TRF-1', at, 'run-9']);
  });
});
