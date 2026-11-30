import { describe, expect, it } from 'vitest';

import {
  collectedByVendor,
  confirmedBySeller,
  isOrderTender,
  onAccount,
  OrderTenders,
} from './order-tender.js';

describe('OrderTenders', () => {
  it('carries the five ways a buyer pays one vendor order', () => {
    expect(OrderTenders).toEqual(['card', 'cash', 'cod', 'link', 'account']);
  });

  it.each(OrderTenders)('accepts %s', value => {
    expect(isOrderTender(value)).toBe(true);
  });

  it.each(['cashOnDelivery', undefined, 7])('rejects %s', value => {
    expect(isOrderTender(value)).toBe(false);
  });
});

describe('confirmedBySeller', () => {
  it('is true for a payment link alone', () => {
    expect(OrderTenders.filter(confirmedBySeller)).toEqual(['link']);
  });
});

describe('collectedByVendor', () => {
  it('is true for cash on delivery and a payment link on the storefront', () => {
    expect(OrderTenders.filter(tender => collectedByVendor(tender))).toEqual([
      'cod',
      'link',
    ]);
    expect(
      OrderTenders.filter(tender => collectedByVendor(tender, 'storefront')),
    ).toEqual(['cod', 'link']);
  });

  it("is true for every tender on a channel of the vendor's own", () => {
    for (const channel of ['counter', 'phone', 'external']) {
      expect(
        OrderTenders.filter(tender => collectedByVendor(tender, channel)),
      ).toEqual(OrderTenders);
    }
  });
});

describe('onAccount', () => {
  it('names the one tender owed on the customer’s account', () => {
    expect(OrderTenders.filter(onAccount)).toEqual(['account']);
  });
});
