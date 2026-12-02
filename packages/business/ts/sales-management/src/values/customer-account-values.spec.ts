import { describe, expect, it } from 'vitest';

import { isDebit } from './account-movement-kind.js';
import { agingOf } from './aging.js';
import { customerPriceOf, CustomerPriceRow } from './customer-price.js';
import { isCustomerStatus } from './customer-status.js';

const DAY = 86_400_000;
const asOf = new Date('2026-12-31T00:00:00Z');
const ago = (days: number) => new Date(asOf.getTime() - days * DAY);

describe('agingOf', () => {
  it('ages what is owed by the day of its charge', () => {
    expect(
      agingOf(
        [
          { kind: 'charge', amount: 100, recordedAt: ago(10) },
          { kind: 'charge', amount: 200, recordedAt: ago(45) },
          { kind: 'charge', amount: 300, recordedAt: ago(75) },
          { kind: 'charge', amount: 400, recordedAt: ago(120) },
        ],
        asOf,
      ),
    ).toEqual({ current: 100, days31to60: 200, days61to90: 300, over90: 400 });
  });

  it('settles the oldest charge first, so the buckets sum to the balance', () => {
    expect(
      agingOf(
        [
          { kind: 'charge', amount: 400, recordedAt: ago(120) },
          { kind: 'charge', amount: 100, recordedAt: ago(10) },
          { kind: 'payment', amount: -450, recordedAt: ago(5) },
          { kind: 'payment', amount: -20, recordedAt: ago(3) },
        ],
        asOf,
      ),
    ).toEqual({ current: 30, days31to60: 0, days61to90: 0, over90: 0 });
  });

  it('settles with a return credit, and pays held credit back from the pool', () => {
    expect(
      agingOf(
        [
          { kind: 'charge', amount: 300, recordedAt: ago(70) },
          { kind: 'return-credit', amount: -500, recordedAt: ago(40) },
          { kind: 'credit-refund', amount: 150, recordedAt: ago(20) },
          { kind: 'charge', amount: 100, recordedAt: ago(10) },
        ],
        asOf,
      ),
    ).toEqual({ current: 50, days31to60: 0, days61to90: 0, over90: 0 });
  });

  it('cancels the charge a reversal names, never the oldest one', () => {
    expect(
      agingOf(
        [
          { id: 'old', kind: 'charge', amount: 100, recordedAt: ago(45) },
          { id: 'new', kind: 'charge', amount: 50, recordedAt: ago(1) },
          {
            id: 'new:reversal',
            kind: 'charge-reversal',
            amount: -50,
            recordedAt: ago(1),
            reference: 'new',
          },
        ],
        asOf,
      ),
    ).toEqual({ current: 0, days31to60: 100, days61to90: 0, over90: 0 });
  });
});

describe('customerPriceOf', () => {
  const price = {
    amount: 500,
    pricePer: 1 as const,
    tiers: [{ from: 10, amount: 350 }],
  };

  it('charges the customer’s own price when it is lower than what the quantity reaches', () => {
    expect(
      customerPriceOf(price, 2, [{ offeringId: 'o', amount: 400 }], 'o'),
    ).toEqual({ amount: 400, priceSource: 'customer' });
  });

  it('keeps the volume price, or the list price, when the customer’s is not lower', () => {
    expect(
      customerPriceOf(price, 10, [{ offeringId: 'o', amount: 400 }], 'o'),
    ).toEqual({ amount: 350, tierFrom: 10, priceSource: 'tier' });
    expect(customerPriceOf(price, 1, undefined, 'o')).toEqual({
      amount: 500,
      priceSource: 'list',
    });
    expect(
      customerPriceOf(price, 1, [{ offeringId: 'other', amount: 1 }], 'o'),
    ).toEqual({ amount: 500, priceSource: 'list' });
  });
});

describe('the customer values', () => {
  it('holds a price row as a value', () => {
    const row = new CustomerPriceRow();
    row.offeringId = 'o';
    row.amount = 7;
    expect([row.offeringId, row.amount]).toEqual(['o', 7]);
  });

  it('knows a debit and a status', () => {
    expect(isDebit('charge')).toBe(true);
    expect(isDebit('payment')).toBe(false);
    expect(isDebit('credit-refund')).toBe(true);
    expect(isDebit('return-credit')).toBe(false);
    expect(isCustomerStatus('retired')).toBe(true);
    expect(isCustomerStatus('gone')).toBe(false);
  });
});
