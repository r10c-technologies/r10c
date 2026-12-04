import { describe, expect, it } from 'vitest';

import {
  CUSTOMER_PRICE_HEADERS,
  customerPriceRowKey,
  customerPriceSheetCsv,
  readCustomerPriceSheet,
  toCustomerPriceRows,
} from './customer-price-sheet.js';

describe('the price sheet', () => {
  it('reads its rows in either locale, refusing a row naming no customer or no product', () => {
    const sheet = readCustomerPriceSheet([
      ['nit or cui', 'sku', 'PRECIO'],
      ['576937-K', 'TOR-14', '8,50'],
      ['', 'TOR-14', '1'],
      ['1234567', '', '1'],
      ['576937k', 'TOR-14 ', '9'],
      ['576937k', 'tor-14', '9'],
      ['1234567', 'CAB-2', ''],
    ]);
    expect(sheet.problems).toEqual([]);

    expect(toCustomerPriceRows(sheet.rows)).toEqual({
      rows: [
        { rowNumber: 2, taxId: '576937-K', sku: 'TOR-14', price: '8,50' },
        { rowNumber: 6, taxId: '576937k', sku: 'tor-14', price: '9' },
        { rowNumber: 7, taxId: '1234567', sku: 'CAB-2' },
      ],
      readable: [
        { rowNumber: 2, taxId: '576937-K', sku: 'TOR-14', price: '8,50' },
        { rowNumber: 5, taxId: '576937k', sku: 'TOR-14', price: '9' },
        { rowNumber: 6, taxId: '576937k', sku: 'tor-14', price: '9' },
        { rowNumber: 7, taxId: '1234567', sku: 'CAB-2' },
      ],
      problems: [
        { rowNumber: 3, code: 'customerImportCellInvalid', column: 'taxId' },
        { rowNumber: 4, code: 'customerImportCellInvalid', column: 'sku' },
        { rowNumber: 5, code: 'customerImportDuplicate', column: 'sku' },
      ],
      unread: [
        { rowNumber: 3, code: 'customerImportCellInvalid', column: 'taxId' },
        { rowNumber: 4, code: 'customerImportCellInvalid', column: 'sku' },
      ],
    });
  });

  it('names a row by its customer and product, as the service compares them', () => {
    expect(
      customerPriceRowKey({ rowNumber: 2, taxId: '576 937-k', sku: ' tor-14' }),
    ).toBe('576937K|tor-14');
  });

  it('refuses a sheet without its price column whole, rather than empty every list', () => {
    expect(
      readCustomerPriceSheet([
        ['NIT o CUI', 'SKU'],
        ['576937K', 'TOR-14'],
      ]).problems,
    ).toEqual([
      { rowNumber: 1, code: 'customerImportColumnMissing', column: 'price' },
    ]);
  });

  it('downloads a list as the sheet it loads from', () => {
    for (const locale of ['es', 'en'] as const) {
      const csv = customerPriceSheetCsv(locale, [
        { taxId: '576937K', sku: 'TOR-14', price: '8,50' },
      ]);
      const [header = '', line] = csv.trimEnd().split('\n');
      expect(header.split(',')).toEqual(
        Object.values(CUSTOMER_PRICE_HEADERS[locale]),
      );
      expect(line).toBe('576937K,TOR-14,"8,50"');
      expect(
        readCustomerPriceSheet(
          csv
            .trimEnd()
            .split('\n')
            .map(
              text =>
                text
                  .match(/("[^"]*"|[^,]+)/g)
                  ?.map(cell => cell.replaceAll('"', '')) ?? [],
            ),
        ).rows,
      ).toEqual([
        {
          rowNumber: 2,
          cells: { taxId: '576937K', sku: 'TOR-14', price: '8,50' },
        },
      ]);
    }
  });
});
