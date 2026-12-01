import { foldText, type Locale, parseScaled } from '@entifix/core';
import { buyerTaxOf, normalizeTaxId } from '@r10c/business-ts-tax-policy';
import { Schema } from 'effect';

import {
  CUSTOMER_IMPORT_CELL_INVALID,
  CUSTOMER_IMPORT_COLUMN_MISSING,
  CUSTOMER_IMPORT_COLUMN_UNKNOWN,
  CUSTOMER_IMPORT_DUPLICATE,
  CUSTOMER_IMPORT_EMPTY,
} from '../failures/customer-import-failures';

/**
 * The sheet a customer import reads, column by column
 * ([ADR 0088 §8](../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)).
 *
 * Pure and framework-free, because it runs twice, as the catalog sheet does
 * (ADR 0084 §2): in the browser, where the preview shows each row's problem
 * before anything is sent, and on the service, which never trusts that
 * preview and asks {@link customerRowRefusal} the same question again.
 */
export const CUSTOMER_IMPORT_COLUMNS = [
  'name',
  'taxIdType',
  'taxId',
  'phone',
  'email',
  'creditLimit',
  'currency',
  'openingBalance',
  'openingDate',
] as const;

export type CustomerImportColumn = (typeof CUSTOMER_IMPORT_COLUMNS)[number];

/** The column a customer cannot be imported without. */
const REQUIRED_CUSTOMER_COLUMNS = ['name'] as const;

/**
 * The header each column takes in each locale. Data rather than catalog
 * copy: it is what a file says, and the template is written from this table,
 * so a template downloaded in one locale is read back in every other.
 */
export const CUSTOMER_IMPORT_HEADERS: Readonly<
  Record<'es' | 'en', Readonly<Record<CustomerImportColumn, string>>>
> = {
  es: {
    name: 'Nombre',
    taxIdType: 'Tipo de identificación',
    taxId: 'NIT o CUI',
    phone: 'Teléfono',
    email: 'Correo',
    creditLimit: 'Límite de crédito',
    currency: 'Moneda',
    openingBalance: 'Saldo inicial',
    openingDate: 'Fecha del saldo',
  },
  en: {
    name: 'Name',
    taxIdType: 'ID type',
    taxId: 'NIT or CUI',
    phone: 'Phone',
    email: 'Email',
    creditLimit: 'Credit limit',
    currency: 'Currency',
    openingBalance: 'Opening balance',
    openingDate: 'Balance date',
  },
};

/** Why one row, or the sheet as a whole (`rowNumber` 1), cannot be imported. */
export interface CustomerImportProblem {
  /** As the sheet shows it: the header is row 1, the first customer row 2. */
  readonly rowNumber: number;
  readonly code: string;
  readonly column?: CustomerImportColumn;
}

/**
 * The refusals of a row that could not be read at all. The browser is the
 * only side that sees them, so the import sends them apart for its record to
 * count (ADR 0084 §2).
 */
export const CUSTOMER_IMPORT_READ_REFUSALS = [
  CUSTOMER_IMPORT_CELL_INVALID,
] as const;

/** One row on the wire: what {@link toCustomerRows} answered in the browser. */
export const CustomerImportRowSchema = Schema.Struct({
  rowNumber: Schema.Int,
  name: Schema.String,
  /** `nit`, `cui` or `cf`, as read; anything else is the row's refusal. */
  taxIdType: Schema.optional(Schema.String),
  taxId: Schema.optional(Schema.String),
  phone: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  /** The account's currency: the limit's and the opening balance's. */
  currency: Schema.optional(Schema.String),
  /** Minor units of `currency`. */
  creditLimit: Schema.optional(Schema.Int),
  /** Minor units of `currency`: what the customer owed before this book. */
  openingBalance: Schema.optional(Schema.Int),
  /** `YYYY-MM-DD`: when that balance arose, which its aging counts from. */
  openingDate: Schema.optional(Schema.String),
});

export type CustomerImportRow = typeof CustomerImportRowSchema.Type;

/** One row of the sheet, its cells keyed by column, before anything is read. */
export interface CustomerSheetRow {
  readonly rowNumber: number;
  readonly cells: Readonly<Partial<Record<CustomerImportColumn, string>>>;
}

/** A spreadsheet date, as `read-excel-file` hands one, written as `YYYY-MM-DD`. */
const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

const cellText = (value: unknown): string =>
  value instanceof Date
    ? Number.isNaN(value.getTime())
      ? ''
      : isoDay(value)
    : value === null || value === undefined
      ? ''
      : String(value).trim();

/** Every spelling a column's header may take, folded. */
const HEADER_COLUMNS: ReadonlyMap<string, CustomerImportColumn> = new Map(
  CUSTOMER_IMPORT_COLUMNS.flatMap(column => [
    [foldText(column), column] as const,
    ...Object.values(CUSTOMER_IMPORT_HEADERS).map(
      headers => [foldText(headers[column]), column] as const,
    ),
  ]),
);

/**
 * The sheet's rows by column, and what keeps the sheet as a whole from being
 * read: an unknown header, or the name column missing. Empty rows are
 * dropped; a row keeps the number the sheet showed it at.
 */
export const readCustomerSheet = (
  table: readonly (readonly unknown[])[],
): {
  readonly rows: readonly CustomerSheetRow[];
  readonly problems: readonly CustomerImportProblem[];
} => {
  const [header = [], ...body] = table;
  const problems: CustomerImportProblem[] = [];
  const columns = header.map(cell => {
    const text = cellText(cell);
    if (text === '') return undefined;
    const column = HEADER_COLUMNS.get(foldText(text));
    if (column === undefined)
      problems.push({ rowNumber: 1, code: CUSTOMER_IMPORT_COLUMN_UNKNOWN });
    return column;
  });
  for (const required of REQUIRED_CUSTOMER_COLUMNS) {
    if (!columns.includes(required))
      problems.push({
        rowNumber: 1,
        code: CUSTOMER_IMPORT_COLUMN_MISSING,
        column: required,
      });
  }
  const rows: CustomerSheetRow[] = [];
  for (const [index, line] of body.entries()) {
    const cells: Partial<Record<CustomerImportColumn, string>> = {};
    for (const [position, column] of columns.entries()) {
      const text = cellText(line[position]);
      if (column !== undefined && text !== '') cells[column] = text;
    }
    if (Object.keys(cells).length > 0)
      rows.push({ rowNumber: index + 2, cells });
  }
  if (problems.length === 0 && rows.length === 0)
    problems.push({ rowNumber: 1, code: CUSTOMER_IMPORT_EMPTY });
  return { rows, problems };
};

/** The ISO 4217 codes this runtime knows, read once. */
const KNOWN_CURRENCIES: ReadonlySet<string> = new Set(
  Intl.supportedValuesOf('currency'),
);

/**
 * How many decimals a currency's minor unit holds, as `Intl` knows it, so an
 * amount is never scaled by a guess; `undefined` for a code that is no
 * currency.
 */
const minorUnitDigits = (currency: string): number | undefined =>
  KNOWN_CURRENCIES.has(currency)
    ? new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits
    : undefined;

/** How a vendor may spell an id type, folded, and what it stands for. */
const TAX_ID_TYPES: ReadonlyMap<string, string> = new Map([
  ['nit', 'nit'],
  ['cui', 'cui'],
  ['dpi', 'cui'],
  ['cf', 'cf'],
  ['c/f', 'cf'],
  ['consumidor final', 'cf'],
]);

/** A row that could not be read: the column whose cell would not read. */
interface RowUnreadable {
  readonly unreadable: CustomerImportColumn;
}

/** An amount in the minor unit, `undefined` when the cell is empty, or `NaN`. */
const moneyIn = (
  text: string | undefined,
  digits: number,
  locale: Locale,
): number | undefined => {
  if (text === undefined) return undefined;
  const amount = parseScaled(text, digits, locale);
  return amount === undefined || amount < 0 ? Number.NaN : amount;
};

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * A day as `YYYY-MM-DD`, or `undefined` when it names no day. `2026-09-30`
 * in any locale; otherwise day first in Spanish (`30/09/2026`) and month
 * first in English (`09/30/2026`), as each locale's spreadsheets write it.
 */
export const dayOf = (text: string, locale: Locale): string | undefined => {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const [year, month, day] =
    iso !== null
      ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
      : local !== null
        ? locale === 'en'
          ? [Number(local[3]), Number(local[1]), Number(local[2])]
          : [Number(local[3]), Number(local[2]), Number(local[1])]
        : [Number.NaN, Number.NaN, Number.NaN];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return undefined;
  return `${String(year)}-${pad(month)}-${pad(day)}`;
};

const readRow = (
  row: CustomerSheetRow,
  locale: Locale,
  defaultCurrency: string,
): CustomerImportRow | RowUnreadable => {
  const { cells } = row;
  const name = cells.name;
  if (name === undefined) return { unreadable: 'name' };
  const statesMoney =
    cells.creditLimit !== undefined || cells.openingBalance !== undefined;
  const currency = cells.currency?.toUpperCase() ?? defaultCurrency;
  const digits = minorUnitDigits(currency);
  if (statesMoney && digits === undefined) return { unreadable: 'currency' };
  const creditLimit = moneyIn(cells.creditLimit, digits ?? 0, locale);
  if (Number.isNaN(creditLimit)) return { unreadable: 'creditLimit' };
  const openingBalance = moneyIn(cells.openingBalance, digits ?? 0, locale);
  if (Number.isNaN(openingBalance)) return { unreadable: 'openingBalance' };
  const openingDate =
    cells.openingDate === undefined
      ? undefined
      : dayOf(cells.openingDate, locale);
  if (cells.openingDate !== undefined && openingDate === undefined)
    return { unreadable: 'openingDate' };
  const typed = cells.taxIdType;
  const taxIdType =
    typed === undefined
      ? // A tax id with no type is a NIT: that is what a Guatemalan sheet
        // means by one, and a CUI written there is refused by its check.
        cells.taxId === undefined
        ? undefined
        : 'nit'
      : (TAX_ID_TYPES.get(foldText(typed)) ?? typed);
  return {
    rowNumber: row.rowNumber,
    name,
    ...(taxIdType === undefined ? {} : { taxIdType }),
    ...(cells.taxId === undefined ? {} : { taxId: cells.taxId }),
    ...(cells.phone === undefined ? {} : { phone: cells.phone }),
    ...(cells.email === undefined ? {} : { email: cells.email }),
    ...(statesMoney ? { currency } : {}),
    ...(creditLimit === undefined ? {} : { creditLimit }),
    ...(openingBalance === undefined ? {} : { openingBalance }),
    ...(openingDate === undefined ? {} : { openingDate }),
  };
};

/** An address with one `@`, something before it and a dotted domain after. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The longest text a name, a phone or an address may be. */
const MAX_TEXT = 200;

/**
 * Why a row the sheet read cannot be imported, or `undefined` when it can —
 * the rules a customer save and `set-credit-limit` would apply, asked of the
 * row at once, plus the opening balance's own. `today` is the import's day: a
 * balance cannot have arisen after it. The service runs it again on every row
 * it receives.
 */
export const customerRowRefusal = (
  row: CustomerImportRow,
  today: Date,
):
  | (CustomerImportProblem & { readonly column: CustomerImportColumn })
  | undefined => {
  const at = (code: string, column: CustomerImportColumn) => ({
    rowNumber: row.rowNumber,
    code,
    column,
  });
  const name = row.name.trim();
  if (name === '' || name.length > MAX_TEXT)
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'name');
  const tax = buyerTaxOf({
    idType: row.taxIdType ?? 'cf',
    ...(row.taxId === undefined ? {} : { taxId: row.taxId }),
    name,
  });
  if (!tax.ok)
    return tax.problem === 'invalidTaxIdType'
      ? at('invalidTaxIdType', 'taxIdType')
      : at('invalidTaxId', 'taxId');
  if (row.phone !== undefined && row.phone.trim().length > MAX_TEXT)
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'phone');
  if (row.email !== undefined && !EMAIL.test(row.email.trim()))
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'email');
  const statesMoney =
    row.creditLimit !== undefined || row.openingBalance !== undefined;
  if (
    statesMoney &&
    (row.currency === undefined || minorUnitDigits(row.currency) === undefined)
  )
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'currency');
  if (
    row.creditLimit !== undefined &&
    (!Number.isSafeInteger(row.creditLimit) || row.creditLimit < 0)
  )
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'creditLimit');
  if (
    row.openingBalance !== undefined &&
    (!Number.isSafeInteger(row.openingBalance) || row.openingBalance <= 0)
  )
    return at(CUSTOMER_IMPORT_CELL_INVALID, 'openingBalance');
  if (row.openingDate !== undefined) {
    // A date says when a balance arose, so it is never stated alone.
    if (row.openingBalance === undefined)
      return at(CUSTOMER_IMPORT_CELL_INVALID, 'openingDate');
    const day = dayOf(row.openingDate, 'en');
    if (day !== row.openingDate || day > isoDay(today))
      return at(CUSTOMER_IMPORT_CELL_INVALID, 'openingDate');
  }
  return undefined;
};

/**
 * The tax id a row identifies its customer by, normalized as a save stores
 * it — or `undefined` for a consumidor final, who is told apart by name.
 */
export const customerRowTaxId = (row: CustomerImportRow): string | undefined =>
  row.taxIdType === undefined ||
  row.taxIdType === 'cf' ||
  row.taxId === undefined
    ? undefined
    : normalizeTaxId(row.taxId);

/**
 * When a row's opening balance arose: noon UTC of its day, or `today` when it
 * names none. Noon rather than midnight, so the day a sheet states is the day
 * a statement shows in Guatemala (UTC−6) and every other American zone.
 */
export const openingDateOf = (row: CustomerImportRow, today: Date): Date =>
  row.openingDate === undefined
    ? today
    : new Date(`${row.openingDate}T12:00:00.000Z`);

/**
 * The sheet's rows as the service takes them, and every row's problem. A tax
 * id the sheet repeats is refused on every row after the first, and so is a
 * name repeated among rows with none: one row creates or changes one
 * customer.
 */
export const toCustomerRows = (
  sheet: readonly CustomerSheetRow[],
  options: {
    readonly locale: Locale;
    readonly defaultCurrency: string;
    readonly today: Date;
  },
): {
  /** The rows that can be imported. */
  readonly rows: readonly CustomerImportRow[];
  /** Every row's problem, to show before anything is sent. */
  readonly problems: readonly CustomerImportProblem[];
  /** Every row that could be read, importable or not, in sheet order. */
  readonly readable: readonly CustomerImportRow[];
  /** The rows that could not be read, and why. */
  readonly unread: readonly CustomerImportProblem[];
} => {
  const rows: CustomerImportRow[] = [];
  const problems: CustomerImportProblem[] = [];
  const readable: CustomerImportRow[] = [];
  const unread: CustomerImportProblem[] = [];
  const names = new Set<string>();
  const taxIds = new Set<string>();
  for (const sheetRow of sheet) {
    const row = readRow(sheetRow, options.locale, options.defaultCurrency);
    if ('unreadable' in row) {
      const problem = {
        rowNumber: sheetRow.rowNumber,
        code: CUSTOMER_IMPORT_CELL_INVALID,
        column: row.unreadable,
      };
      problems.push(problem);
      unread.push(problem);
      continue;
    }
    readable.push(row);
    const refused = customerRowRefusal(row, options.today);
    if (refused !== undefined) {
      problems.push(refused);
      continue;
    }
    const taxId = customerRowTaxId(row);
    if (taxId !== undefined) {
      if (taxIds.has(taxId)) {
        problems.push({
          rowNumber: row.rowNumber,
          code: CUSTOMER_IMPORT_DUPLICATE,
          column: 'taxId',
        });
        continue;
      }
      taxIds.add(taxId);
      rows.push(row);
      continue;
    }
    const folded = foldText(row.name);
    if (names.has(folded)) {
      problems.push({
        rowNumber: row.rowNumber,
        code: CUSTOMER_IMPORT_DUPLICATE,
        column: 'name',
      });
      continue;
    }
    names.add(folded);
    rows.push(row);
  }
  return { rows, problems, readable, unread };
};

/**
 * The template a vendor fills in: the header row in their locale and two
 * example rows — a customer with a NIT, a limit and what they owe, and a
 * consumidor final with a phone alone — as CSV. Written from
 * {@link CUSTOMER_IMPORT_HEADERS}, so it always reads back.
 */
export const customerImportTemplateCsv = (locale: 'es' | 'en'): string => {
  const headers = CUSTOMER_IMPORT_HEADERS[locale];
  const examples: readonly Readonly<Record<CustomerImportColumn, string>>[] = [
    {
      name: locale === 'es' ? 'Constructora Ejemplo' : 'Example Builders',
      taxIdType: 'NIT',
      taxId: '576937-K',
      phone: '5555-0101',
      email: 'compras@example.com',
      creditLimit: '5000.00',
      currency: 'GTQ',
      openingBalance: '1250.00',
      openingDate: locale === 'es' ? '15/10/2026' : '10/15/2026',
    },
    {
      name: locale === 'es' ? 'Taller Ejemplo' : 'Example Workshop',
      taxIdType: 'CF',
      taxId: '',
      phone: '5555-0202',
      email: '',
      creditLimit: '',
      currency: '',
      openingBalance: '',
      openingDate: '',
    },
  ];
  // No header or example holds a separator, so nothing needs quoting.
  const line = (values: readonly string[]) => values.join(',');
  return `${[
    line(CUSTOMER_IMPORT_COLUMNS.map(column => headers[column])),
    ...examples.map(example =>
      line(CUSTOMER_IMPORT_COLUMNS.map(column => example[column])),
    ),
  ].join('\n')}\n`;
};
