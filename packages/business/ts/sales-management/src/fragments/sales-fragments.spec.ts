import { describe, expect, it } from 'vitest';

import {
  SALES_FRAGMENTS,
  salesChargeAccount,
  salesCreditAccount,
} from './sales-fragments.js';

describe('the sales fragments', () => {
  it('charge a sale on account before the commit point, on sales-service', () => {
    expect(SALES_FRAGMENTS).toEqual([salesChargeAccount, salesCreditAccount]);
    expect(salesCreditAccount).toMatchObject({
      id: 'sales.credit-account',
      kind: 'retriable',
      participant: 'sales-service',
    });
    expect(salesChargeAccount).toMatchObject({
      id: 'sales.charge-account',
      kind: 'compensatable',
      participant: 'sales-service',
    });
  });
});
