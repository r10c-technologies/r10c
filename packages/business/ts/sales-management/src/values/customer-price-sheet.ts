import {
  readSheet,
  sheetCsv,
  type SheetLayout,
  type SheetProblem,
  type SheetRow,
} from '@entifix/core';
import { normalizeTaxId } from '@r10c/business-ts-tax-policy';
import { Schema } from 'effect';

import {
  CUSTOMER_IMPORT_CELL_INVALID,
  CUSTOMER_IMPORT_COLUMN_MISSING,
  CUSTOMER_IMPORT_COLUMN_UNKNOWN,
  CUSTOMER_IMPORT_DUPLICATE,
  CUSTOMER_IMPORT_EMPTY,
} from '../failures/customer-import-failures';

/**
 * The sheet a customer's prices load from and download as (ADR 0088 §10):
 * one price per row, its customer by NIT or CUI and its product by SKU. A row
 * with no price takes that product off the customer's list.
 */
export const CUSTOMER_PRICE_COLUMNS = ['taxId', 'sku', 'price'] as const;

export type CustomerPriceColumn = (typeof CUSTOMER_PRICE_COLUMNS)[number];

/** Every locale's header for each column; a header is read in any of them. */
export const CUSTOMER_PRICE_HEADERS: Readonly<
  Record<'es' | 'en', Readonly<Record<CustomerPriceColumn, string>>>
> = {
  es: { taxId: 'NIT o CUI', sku: 'SKU', price: 'Precio' },
  en: { taxId: 'NIT or CUI', sku: 'SKU', price: 'Price' },
};

/**
 * The price sheet's layout, which `readSheet` reads a table by. All three
 * columns are required: an empty price cell takes a product off a list, so a
 * sheet that lost its price column would otherwise empty every list it names.
 */
export const CUSTOMER_PRICE_LAYOUT: SheetLayout<CustomerPriceColumn> = {
  columns: CUSTOMER_PRICE_COLUMNS,
  required: ['taxId', 'sku', 'price'],
  headers: CUSTOMER_PRICE_HEADERS,
  codes: {
    unknown: CUSTOMER_IMPORT_COLUMN_UNKNOWN,
    missing: CUSTOMER_IMPORT_COLUMN_MISSING,
    empty: CUSTOMER_IMPORT_EMPTY,
  },
};

/**
 * One price row as the service receives it. The price stays the text the
 * sheet held: how many decimals it may have is its product's currency's,
 * which only the SKU's published offering says, so the service scales it.
 */
export const CustomerPriceRowSchema = Schema.Struct({
  rowNumber: Schema.Int,
  taxId: Schema.String,
  sku: Schema.String,
  /** As typed; absent takes the product off the customer's list. */
  price: Schema.optional(Schema.String),
});

export type CustomerPriceSheetRow = typeof CustomerPriceRowSchema.Type;

/** Why a price row, or the sheet as a whole, cannot be imported. */
export type CustomerPriceProblem = SheetProblem<CustomerPriceColumn>;

/** The sheet's rows by column, and what keeps the sheet whole from reading. */
export const readCustomerPriceSheet = (
  table: readonly (readonly unknown[])[],
) => readSheet(CUSTOMER_PRICE_LAYOUT, table);

/**
 * The customer and the product a row names, as the service compares them: a
 * SKU exactly as the catalog keeps it, trimmed, since `tor-14` and `TOR-14`
 * may be two products.
 */
export const customerPriceRowKey = (row: CustomerPriceSheetRow) =>
  `${normalizeTaxId(row.taxId)}|${row.sku.trim()}`;

/**
 * The sheet's rows as the import's body: a row naming no customer or no
 * product could not be read; a later row naming the customer and product of
 * an earlier one is refused, since which of the two prices holds is not for
 * the service to guess. What is left the service checks again.
 */
export const toCustomerPriceRows = (
  sheet: readonly SheetRow<CustomerPriceColumn>[],
) => {
  const rows: CustomerPriceSheetRow[] = [];
  const readable: CustomerPriceSheetRow[] = [];
  const problems: CustomerPriceProblem[] = [];
  const unread: CustomerPriceProblem[] = [];
  const seen = new Set<string>();
  for (const { rowNumber, cells } of sheet) {
    const missing =
      cells.taxId === undefined
        ? 'taxId'
        : cells.sku === undefined
          ? 'sku'
          : undefined;
    if (missing !== undefined) {
      const problem: CustomerPriceProblem = {
        rowNumber,
        code: CUSTOMER_IMPORT_CELL_INVALID,
        column: missing,
      };
      problems.push(problem);
      unread.push(problem);
      continue;
    }
    const row: CustomerPriceSheetRow = {
      rowNumber,
      taxId: String(cells.taxId),
      sku: String(cells.sku),
      ...(cells.price === undefined ? {} : { price: cells.price }),
    };
    readable.push(row);
    const key = customerPriceRowKey(row);
    if (seen.has(key)) {
      problems.push({
        rowNumber,
        code: CUSTOMER_IMPORT_DUPLICATE,
        column: 'sku',
      });
      continue;
    }
    seen.add(key);
    rows.push(row);
  }
  return { rows, problems, readable, unread };
};

/** One price as it downloads: the customer's tax id, the SKU, the amount. */
export interface CustomerPriceLine {
  readonly taxId: string;
  readonly sku: string;
  /** The amount as the locale writes it, ready to edit and load again. */
  readonly price: string;
}

/**
 * A customer's prices as the sheet they load from — so a list downloads,
 * changes in a spreadsheet and loads back — or the empty template when there
 * are none.
 */
export const customerPriceSheetCsv = (
  locale: 'es' | 'en',
  lines: readonly CustomerPriceLine[],
): string => sheetCsv(CUSTOMER_PRICE_LAYOUT, locale, lines);
