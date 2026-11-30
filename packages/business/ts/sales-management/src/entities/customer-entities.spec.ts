import { describe, expect, it } from 'vitest';

import { AccountMovement } from './account-movement/index.js';
import { Customer } from './customer/index.js';
import { CustomerAccount } from './customer-account/index.js';

describe('the customer entities', () => {
  it('holds a customer’s terms', () => {
    const customer = Object.assign(new Customer('Ferretería Sol'), {
      id: 'k-1',
      taxIdType: 'nit',
      taxId: '12345679',
      phone: '+50255550000',
      email: 'sol@example.com',
      status: 'retired',
      prices: [{ offeringId: 'o', amount: 1 }],
      revision: 2,
    });
    expect(customer).toMatchObject({
      id: 'k-1',
      name: 'Ferretería Sol',
      taxIdType: 'nit',
      taxId: '12345679',
      phone: '+50255550000',
      email: 'sol@example.com',
      status: 'retired',
      revision: 2,
    });
    expect(customer.prices).toHaveLength(1);
  });

  it('reads what is still available on an account, never below zero', () => {
    const account = new CustomerAccount('k-1', 'GTQ');
    account.creditLimit = 1_000;
    account.balance = 400;
    account.version = 3;
    expect(account).toMatchObject({ id: 'k-1', currency: 'GTQ', version: 3 });
    expect(account.available).toBe(600);
    account.balance = 1_200;
    expect(account.available).toBe(0);
    account.id = 'k-2';
    account.currency = 'USD';
    expect([account.id, account.currency]).toEqual(['k-2', 'USD']);
  });

  it('holds one line of an account', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    const line = Object.assign(
      new AccountMovement('k-1', 'charge', 500, 'GTQ', at),
      {
        id: 'm-1',
        orderId: 'o-1',
        orderNumber: 'R-1',
        reference: 'REC',
      },
    );
    line.customerId = 'k-2';
    line.kind = 'charge-reversal';
    line.amount = -500;
    line.currency = 'USD';
    line.recordedAt = at;
    expect(line).toMatchObject({
      id: 'm-1',
      customerId: 'k-2',
      kind: 'charge-reversal',
      amount: -500,
      currency: 'USD',
      orderId: 'o-1',
      orderNumber: 'R-1',
      reference: 'REC',
      recordedAt: at,
    });
    expect(new AccountMovement()).toMatchObject({ kind: 'payment', amount: 0 });
  });
});
