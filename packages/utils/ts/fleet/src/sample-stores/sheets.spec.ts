import { describe, expect, it } from 'vitest';

import { sampleSkuOf, SEEDED_VENDORS } from '../seeded-vendors.js';
import {
  DEMO_BUYER,
  SAMPLE_SHEETS,
  sampleCustomerCells,
  sheetDateEs,
} from './sheets.js';

/** SAT's check character for a NIT's body. */
const nitIsValid = (nit: string) => {
  const body = nit.slice(0, -1);
  const sum = [...body]
    .reverse()
    .reduce((total, digit, at) => total + Number(digit) * (at + 2), 0);
  const check = (11 - (sum % 11)) % 11;
  return nit.slice(-1) === (check === 10 ? 'K' : String(check));
};

describe('the sample sheets', () => {
  it('keep one book per store', () => {
    expect(Object.keys(SAMPLE_SHEETS).sort()).toEqual(
      SEEDED_VENDORS.map(vendor => vendor.vertical).sort(),
    );
  });

  it.each(SEEDED_VENDORS)(
    'price only $vertical products the store sells, for customers its sheet names',
    vendor => {
      const book = SAMPLE_SHEETS[vendor.vertical];
      const skus = new Set(vendor.products.map(sampleSkuOf));
      const taxIds = new Set(book.customers.map(row => row.taxId));
      for (const row of book.prices) {
        expect(skus).toContain(row.sku);
        expect(taxIds).toContain(row.taxId);
      }
    },
  );

  it.each(SEEDED_VENDORS)(
    'give $vertical customers valid NITs and list the demo buyer with credit',
    vendor => {
      const book = SAMPLE_SHEETS[vendor.vertical];
      for (const row of book.customers)
        if (row.taxIdType === 'NIT')
          expect(nitIsValid(row.taxId ?? '')).toBe(true);
      expect(book.customers).toContainEqual(
        expect.objectContaining({
          email: DEMO_BUYER.email,
          taxId: DEMO_BUYER.taxId,
          creditLimit: expect.any(String),
        }),
      );
    },
  );

  it('dates a balance in days before the day the sheet is written', () => {
    const today = new Date('2026-12-04T12:00:00.000Z');
    expect(sheetDateEs(today, 75)).toBe('20/09/2026');
    expect(
      sampleCustomerCells(
        [
          {
            name: 'Debe',
            taxIdType: 'NIT',
            taxId: '12345679',
            openingBalance: '10.00',
            openingDaysAgo: 3,
          },
          { name: 'Contado' },
        ],
        today,
      ),
    ).toEqual([
      {
        name: 'Debe',
        taxIdType: 'NIT',
        taxId: '12345679',
        phone: '',
        email: '',
        creditLimit: '',
        currency: 'GTQ',
        openingBalance: '10.00',
        openingDate: '01/12/2026',
      },
      {
        name: 'Contado',
        taxIdType: '',
        taxId: '',
        phone: '',
        email: '',
        creditLimit: '',
        currency: '',
        openingBalance: '',
        openingDate: '',
      },
    ]);
  });
});
