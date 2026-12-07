import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { PayoutDisbursementTag } from '../ports/settlement-ports.js';
import { DisburseVendorPayoutUC } from './disburse-payout.js';

const at = new Date('2026-03-02T10:00:00.000Z');

const disburse = (transferReference: string, commandId?: string) => {
  const calls: unknown[] = [];
  const result = Effect.runPromise(
    Effect.result(
      DisburseVendorPayoutUC.run({
        payoutId: 'p-1',
        payload: { transferReference },
        at,
        ...(commandId === undefined ? {} : { commandId }),
      }).pipe(
        Effect.provideService(PayoutDisbursementTag, {
          disburse: (payoutId, transfer) =>
            Effect.sync(() => {
              calls.push({ payoutId, ...transfer });
              return { runPaid: true };
            }),
        }),
      ),
    ),
  );
  return { calls, result };
};

describe('DisburseVendorPayoutUC', () => {
  it('records the trimmed reference at the moment given', async () => {
    const { calls, result } = disburse('  TRF-1 ');

    expect(await result).toMatchObject({
      success: { status: 'disbursed', runPaid: true },
    });
    expect(calls).toEqual([
      { payoutId: 'p-1', transferReference: 'TRF-1', at },
    ]);
  });

  it('passes the request’s key on, so a retry is answered from the store', async () => {
    const { calls, result } = disburse('TRF-1', 'key-1');
    await result;

    expect(calls).toEqual([
      { payoutId: 'p-1', transferReference: 'TRF-1', at, commandId: 'key-1' },
    ]);
  });

  it('refuses a transfer with no reference, and records nothing', async () => {
    const { calls, result } = disburse('   ');

    expect(await result).toMatchObject({
      failure: { _tag: 'Invalid' },
    });
    expect(calls).toEqual([]);
  });
});
