import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  type CarriedPayout,
  SettlementLedgerTag,
} from '../ports/settlement-ports.js';
import type { PayoutEntry } from '../values/commission.js';
import { EMPTY_BALANCE, vendorBalance } from './vendor-balance.js';

const over = (
  lines: readonly PayoutEntry[],
  carried: readonly CarriedPayout[] = [],
) => {
  const asked: string[] = [];
  const ledger = {
    unsettledFor: (vendorId: string) =>
      Effect.sync(() => {
        asked.push(vendorId);
        return lines;
      }),
    carriedFor: () => Effect.succeed(carried),
  };
  const run = (reader: { partyRole?: string; organizationId?: string }) =>
    Effect.runPromiseExit(
      vendorBalance(reader).pipe(
        Effect.provideService(SettlementLedgerTag, ledger),
      ),
    );
  return { asked, run };
};

const vendor = { partyRole: 'vendor', organizationId: 'v-1' };

describe('vendorBalance', () => {
  it('folds the vendor’s unsettled lines the way a payout does', async () => {
    const { asked, run } = over([
      { saleAmount: 100, commissionAmount: 10, currency: 'GTQ' },
      {
        saleAmount: 50,
        commissionAmount: 5,
        currency: 'GTQ',
        collectedBy: 'vendor',
      },
    ]);

    expect(await run(vendor)).toEqual(
      Exit.succeed({ amount: 85, currency: 'GTQ', unsettledEntries: 2 }),
    );
    expect(asked).toEqual(['v-1']);
  });

  it('answers the empty balance for a vendor owed nothing', async () => {
    expect(await over([]).run(vendor)).toEqual(Exit.succeed(EMPTY_BALANCE));
  });

  it('reads nothing for a caller who is not a vendor with an organization', async () => {
    const { asked, run } = over([
      { saleAmount: 100, commissionAmount: 10, currency: 'GTQ' },
    ]);

    for (const reader of [
      { partyRole: 'operator', organizationId: 'v-1' },
      { partyRole: 'vendor' },
      {},
    ]) {
      expect(await run(reader)).toEqual(Exit.succeed(EMPTY_BALANCE));
    }
    expect(asked).toEqual([]);
  });

  it('refuses lines in two currencies, as the run does', async () => {
    const exit = await over([
      { saleAmount: 100, commissionAmount: 10, currency: 'GTQ' },
      { saleAmount: 100, commissionAmount: 10, currency: 'USD' },
    ]).run(vendor);

    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain('MixedCurrencies');
  });

  it('nets a carried debt into the next run, and predicts none without lines (ADR 0058 §9)', async () => {
    const debt = [{ id: 'p-1', amount: -30, currency: 'GTQ' }];

    // No lines, no run payout: the debt stays carried, so nothing is owed yet.
    expect(await over([], debt).run(vendor)).toEqual(
      Exit.succeed({ amount: 0, unsettledEntries: 0 }),
    );
    expect(
      await over(
        [{ saleAmount: 100, commissionAmount: 10, currency: 'GTQ' }],
        debt,
      ).run(vendor),
    ).toEqual(
      Exit.succeed({ amount: 60, currency: 'GTQ', unsettledEntries: 1 }),
    );
  });
});
