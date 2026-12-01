import { describe, expect, it } from 'vitest';

import {
  CUSTOMER_IMPORT_HEADERS,
  type CustomerImportRow,
  customerImportTemplateCsv,
  customerRowRefusal,
  customerRowTaxId,
  dayOf,
  openingDateOf,
  readCustomerSheet,
  toCustomerRows,
} from './customer-import-sheet.js';

const TODAY = new Date('2026-11-30T15:00:00.000Z');
const OPTIONS = {
  locale: 'es' as const,
  defaultCurrency: 'GTQ',
  today: TODAY,
};

/** A sheet as `readCustomerSheet` reads one: header row, then the body. */
const table = (...rows: unknown[][]) => rows;

describe('reading a customer sheet', () => {
  it('reads headers in either locale, blind to case and accents, and drops empty rows', () => {
    const { rows, problems } = readCustomerSheet(
      table(
        ['NOMBRE', 'telefono', 'Email', ''],
        ['Taller Luna', '5555-0202', null, 'ignored'],
        ['', null, undefined],
        [' Sol ', '', 'a@b.co'],
      ),
    );

    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { rowNumber: 2, cells: { name: 'Taller Luna', phone: '5555-0202' } },
      { rowNumber: 4, cells: { name: 'Sol', email: 'a@b.co' } },
    ]);
  });

  it('writes a workbook date as its day', () => {
    const { rows } = readCustomerSheet(
      table(
        ['name', 'openingDate'],
        ['Sol', new Date('2026-09-16T12:00:00.000Z')],
        ['Luna', new Date('nope')],
      ),
    );

    expect(rows).toEqual([
      { rowNumber: 2, cells: { name: 'Sol', openingDate: '2026-09-16' } },
      { rowNumber: 3, cells: { name: 'Luna' } },
    ]);
  });

  it('refuses an unknown column and a missing name column', () => {
    expect(
      readCustomerSheet(table(['Correo', 'Apodo'], ['a@b.co', 'x'])).problems,
    ).toEqual([
      { rowNumber: 1, code: 'customerImportColumnUnknown' },
      { rowNumber: 1, code: 'customerImportColumnMissing', column: 'name' },
    ]);
  });

  it('refuses a sheet with no customers, and an empty file', () => {
    expect(readCustomerSheet(table(['Nombre'])).problems).toEqual([
      { rowNumber: 1, code: 'customerImportEmpty' },
    ]);
    expect(readCustomerSheet([]).problems).toEqual([
      { rowNumber: 1, code: 'customerImportColumnMissing', column: 'name' },
    ]);
  });
});

describe('a day', () => {
  it.each([
    ['2026-09-16', 'es', '2026-09-16'],
    ['2026-9-6', 'en', '2026-09-06'],
    ['16/09/2026', 'es', '2026-09-16'],
    ['09/16/2026', 'en', '2026-09-16'],
    ['16.9.2026', 'es', '2026-09-16'],
    ['31/02/2026', 'es', undefined],
    ['09/16/2026', 'es', undefined],
    ['ayer', 'es', undefined],
  ] as const)('%s in %s is %s', (text, locale, day) => {
    expect(dayOf(text, locale)).toBe(day);
  });
});

describe('a customer row', () => {
  const row = (extra: Partial<CustomerImportRow> = {}): CustomerImportRow => ({
    rowNumber: 2,
    name: 'Constructora Sol',
    ...extra,
  });

  it('is importable with a name alone', () => {
    expect(customerRowRefusal(row(), TODAY)).toBeUndefined();
  });

  it.each([
    [{ name: '  ' }, 'customerImportCellInvalid', 'name'],
    [{ name: 'x'.repeat(201) }, 'customerImportCellInvalid', 'name'],
    [{ taxIdType: 'pasaporte' }, 'invalidTaxIdType', 'taxIdType'],
    [{ taxIdType: 'nit', taxId: '123' }, 'invalidTaxId', 'taxId'],
    [{ taxIdType: 'cui', taxId: '12' }, 'invalidTaxId', 'taxId'],
    [{ phone: '1'.repeat(201) }, 'customerImportCellInvalid', 'phone'],
    [{ email: 'sin-arroba' }, 'customerImportCellInvalid', 'email'],
    [{ creditLimit: 100 }, 'customerImportCellInvalid', 'currency'],
    [
      { creditLimit: 100, currency: 'GTO' },
      'customerImportCellInvalid',
      'currency',
    ],
    [
      { creditLimit: -1, currency: 'GTQ' },
      'customerImportCellInvalid',
      'creditLimit',
    ],
    [
      { creditLimit: 1.5, currency: 'GTQ' },
      'customerImportCellInvalid',
      'creditLimit',
    ],
    [
      { openingBalance: 0, currency: 'GTQ' },
      'customerImportCellInvalid',
      'openingBalance',
    ],
    [
      { openingBalance: 2.5, currency: 'GTQ' },
      'customerImportCellInvalid',
      'openingBalance',
    ],
    [{ openingDate: '2026-01-01' }, 'customerImportCellInvalid', 'openingDate'],
    [
      { openingBalance: 100, currency: 'GTQ', openingDate: '2026-12-01' },
      'customerImportCellInvalid',
      'openingDate',
    ],
    [
      { openingBalance: 100, currency: 'GTQ', openingDate: '2026-9-1' },
      'customerImportCellInvalid',
      'openingDate',
    ],
  ] as const)('refuses %o as %s at %s', (extra, code, column) => {
    expect(customerRowRefusal(row(extra), TODAY)).toEqual({
      rowNumber: 2,
      code,
      column,
    });
  });

  it('takes an opening balance dated today or before', () => {
    expect(
      customerRowRefusal(
        row({
          taxIdType: 'nit',
          taxId: '576937-K',
          email: 'compras@example.com',
          phone: '5555',
          currency: 'GTQ',
          creditLimit: 0,
          openingBalance: 100,
          openingDate: '2026-11-30',
        }),
        TODAY,
      ),
    ).toBeUndefined();
  });

  it('names its customer by a normalized NIT or CUI, never a consumidor final', () => {
    expect(customerRowTaxId(row({ taxIdType: 'nit', taxId: '576937-k' }))).toBe(
      '576937K',
    );
    expect(customerRowTaxId(row({ taxIdType: 'cf', taxId: 'CF' }))).toBe(
      undefined,
    );
    expect(customerRowTaxId(row({ taxIdType: 'nit' }))).toBeUndefined();
    expect(customerRowTaxId(row({ taxId: '576937K' }))).toBeUndefined();
  });

  it('dates its opening at the start of its day, or today', () => {
    expect(openingDateOf(row({ openingDate: '2026-09-16' }), TODAY)).toEqual(
      new Date('2026-09-16T12:00:00.000Z'),
    );
    expect(openingDateOf(row(), TODAY)).toBe(TODAY);
  });
});

describe('the sheet as rows', () => {
  const sheetOf = (cells: Record<string, string>[]) =>
    cells.map((one, at) => ({ rowNumber: at + 2, cells: one }));

  it('reads ids, money in the minor unit and days, and keeps only what is stated', () => {
    const { rows, problems, readable, unread } = toCustomerRows(
      sheetOf([
        {
          name: 'Constructora Sol',
          taxIdType: 'NIT',
          taxId: '576937-K',
          phone: '5555-0101',
          email: 'compras@example.com',
          creditLimit: '5.000,00',
          openingBalance: '1.250,50',
          openingDate: '16/09/2026',
        },
        { name: 'Taller Luna', taxIdType: 'Consumidor final' },
        {
          name: 'Vidrios',
          taxId: '576937K',
          currency: 'usd',
          creditLimit: '10',
        },
        { name: 'DPI', taxIdType: 'dpi', taxId: '1234567890123' },
      ]),
      OPTIONS,
    );

    expect(problems).toEqual([
      { rowNumber: 4, code: 'customerImportDuplicate', column: 'taxId' },
    ]);
    expect(unread).toEqual([]);
    expect(readable).toHaveLength(4);
    expect(rows).toEqual([
      {
        rowNumber: 2,
        name: 'Constructora Sol',
        taxIdType: 'nit',
        taxId: '576937-K',
        phone: '5555-0101',
        email: 'compras@example.com',
        currency: 'GTQ',
        creditLimit: 500_000,
        openingBalance: 125_050,
        openingDate: '2026-09-16',
      },
      { rowNumber: 3, name: 'Taller Luna', taxIdType: 'cf' },
      { rowNumber: 5, name: 'DPI', taxIdType: 'cui', taxId: '1234567890123' },
    ]);
  });

  it('keeps an id type it does not know for the refusal to name', () => {
    const { problems, readable } = toCustomerRows(
      sheetOf([{ name: 'Sol', taxIdType: 'RTU' }]),
      OPTIONS,
    );

    expect(readable[0]?.taxIdType).toBe('RTU');
    expect(problems).toEqual([
      { rowNumber: 2, code: 'invalidTaxIdType', column: 'taxIdType' },
    ]);
  });

  it('reports a row it could not read apart, and refuses a repeated name', () => {
    const { rows, problems, unread } = toCustomerRows(
      sheetOf([
        { phone: '5555' },
        { name: 'Sol', creditLimit: '10', currency: 'XXQ' },
        { name: 'Sol', creditLimit: 'mucho' },
        { name: 'Sol', openingBalance: '-5' },
        { name: 'Sol', openingDate: 'ayer' },
        { name: 'Luna' },
        { name: 'LUNA' },
        { name: 'Sin dinero', currency: 'XXQ' },
      ]),
      { ...OPTIONS, locale: 'en' },
    );

    expect(unread).toEqual([
      { rowNumber: 2, code: 'customerImportCellInvalid', column: 'name' },
      { rowNumber: 3, code: 'customerImportCellInvalid', column: 'currency' },
      {
        rowNumber: 4,
        code: 'customerImportCellInvalid',
        column: 'creditLimit',
      },
      {
        rowNumber: 5,
        code: 'customerImportCellInvalid',
        column: 'openingBalance',
      },
      {
        rowNumber: 6,
        code: 'customerImportCellInvalid',
        column: 'openingDate',
      },
    ]);
    expect(problems.at(-1)).toEqual({
      rowNumber: 8,
      code: 'customerImportDuplicate',
      column: 'name',
    });
    // A currency only matters to a row that states money.
    expect(rows).toEqual([
      { rowNumber: 7, name: 'Luna' },
      { rowNumber: 9, name: 'Sin dinero' },
    ]);
  });
});

describe('the template', () => {
  it.each(['es', 'en'] as const)('reads back in %s with no problem', locale => {
    const csv = customerImportTemplateCsv(locale);
    const lines = csv
      .trim()
      .split('\n')
      .map(line => line.split(','));
    const { rows, problems } = readCustomerSheet(lines);

    expect(lines[0]).toEqual(Object.values(CUSTOMER_IMPORT_HEADERS[locale]));
    expect(problems).toEqual([]);
    const read = toCustomerRows(rows, { ...OPTIONS, locale });
    expect(read.problems).toEqual([]);
    expect(read.rows).toHaveLength(2);
  });
});
