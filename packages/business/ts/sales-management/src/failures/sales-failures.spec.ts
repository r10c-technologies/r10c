import { describe, expect, it } from 'vitest';

import {
  AccountCurrencyMismatch,
  ChannelInactive,
  ChannelNotAtCounter,
  CreditLimitExceeded,
  CreditRefundExceedsCredit,
  CustomerEmailMissing,
  CustomerPricesInvalid,
  CustomerRequired,
  CustomerRetired,
  InterestWaiverExceedsInterest,
  OfferingNotYours,
} from './sales-failures.js';

describe('the customer refusals', () => {
  it('say what a till was refused', () => {
    expect(
      [
        new ChannelInactive({ channelId: 'c' }),
        new ChannelNotAtCounter({ channelId: 'c' }),
        new OfferingNotYours({ offeringId: 'o' }),
      ].map(refusal => refusal.code),
    ).toEqual(['channelInactive', 'channelNotAtCounter', 'notYours']);
    expect(new OfferingNotYours({ offeringId: 'o' }).message).toContain('"o"');
    expect(new CustomerEmailMissing({ customerId: 'k' }).code).toBe(
      'customerEmailMissing',
    );
    expect(new CustomerEmailMissing({ customerId: 'k' }).message).toContain(
      'email',
    );
    expect(new ChannelInactive({ channelId: 'c' }).message).toContain(
      'retired',
    );
    expect(new ChannelNotAtCounter({ channelId: 'c' }).message).toContain(
      'storefront',
    );
  });

  it('say what was refused, under the codes the errors catalog keys', () => {
    const refusals = [
      new CreditLimitExceeded({ customerId: 'k', requested: 5, available: 2 }),
      new CreditRefundExceedsCredit({ customerId: 'k', credit: 3 }),
      new CustomerRetired({ customerId: 'k' }),
      new CustomerRequired({}),
      new AccountCurrencyMismatch({
        customerId: 'k',
        currency: 'USD',
        account: 'GTQ',
      }),
      new CustomerPricesInvalid({ problem: 'duplicate', offeringId: 'o' }),
      new CustomerPricesInvalid({ problem: 'tooMany' }),
      new InterestWaiverExceedsInterest({ customerId: 'k', interest: 4 }),
    ];
    expect(refusals.map(refusal => [refusal.code, refusal.message])).toEqual([
      ['creditLimitExceeded', '5 on account for k, 2 available'],
      ['creditRefundExceedsCredit', 'a credit refund cannot exceed the 3 held'],
      ['customerRetired', 'a retired customer takes no sale'],
      ['customerRequired', 'a sale on account names the customer who owes it'],
      ['accountCurrencyMismatch', 'the account is kept in GTQ, not USD'],
      ['customerPricesInvalid', 'the price list is refused (duplicate at o)'],
      ['customerPricesInvalid', 'the price list is refused (tooMany)'],
      [
        'interestWaiverExceedsInterest',
        'a waiver cannot exceed the 4 of interest still charged',
      ],
    ]);
  });
});
