import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * What a customer import refuses a sheet or a row with that no customer save
 * does (ADR 0088 §8). Each is a registered failure, so its `code` is an
 * `errors` catalog key the i18n gate holds to a sentence; a refused row
 * carries the code on the import's record.
 *
 * They are the customer sheet's own codes rather than the catalog sheet's
 * (ADR 0084): a code names one failure, and "another product already has this
 * name" is not what a vendor importing customers should be told.
 */
export const CUSTOMER_IMPORT_COLUMN_UNKNOWN = 'customerImportColumnUnknown';
export const CUSTOMER_IMPORT_COLUMN_MISSING = 'customerImportColumnMissing';
export const CUSTOMER_IMPORT_CELL_INVALID = 'customerImportCellInvalid';
export const CUSTOMER_IMPORT_DUPLICATE = 'customerImportDuplicate';
export const CUSTOMER_IMPORT_EMPTY = 'customerImportEmpty';
export const CUSTOMER_IMPORT_TOO_LARGE = 'customerImportTooLarge';
export const CUSTOMER_OPENING_AFTER_MOVEMENTS = 'customerOpeningAfterMovements';
export const CUSTOMER_PRICE_CUSTOMER_UNKNOWN = 'customerPriceCustomerUnknown';
export const CUSTOMER_PRICE_NOT_LISTED = 'customerPriceNotListed';

const where = {
  rowNumber: Schema.Number,
  column: Schema.optional(Schema.String),
};

/** A header the customer template does not have. */
export class CustomerImportColumnUnknown extends Failure.invalid<CustomerImportColumnUnknown>()(
  'CustomerImportColumnUnknown',
  CUSTOMER_IMPORT_COLUMN_UNKNOWN,
  where,
  { message: () => 'the sheet has a column the customer template does not' },
) {}

/** The one column every customer needs — their name — missing. */
export class CustomerImportColumnMissing extends Failure.invalid<CustomerImportColumnMissing>()(
  'CustomerImportColumnMissing',
  CUSTOMER_IMPORT_COLUMN_MISSING,
  where,
  { message: ({ column }) => `the sheet has no '${String(column)}' column` },
) {}

/** A cell that does not read as what its column holds. */
export class CustomerImportCellInvalid extends Failure.invalid<CustomerImportCellInvalid>()(
  'CustomerImportCellInvalid',
  CUSTOMER_IMPORT_CELL_INVALID,
  where,
  {
    message: ({ rowNumber, column }) =>
      `row ${String(rowNumber)}: '${String(column)}' cannot be read`,
  },
) {}

/**
 * A new customer the sheet or the vendor already has by name, or a tax id an
 * earlier row already used: one row creates or changes one customer.
 */
export class CustomerImportDuplicate extends Failure.conflict<CustomerImportDuplicate>()(
  'CustomerImportDuplicate',
  CUSTOMER_IMPORT_DUPLICATE,
  where,
  {
    message: ({ rowNumber, column }) =>
      `row ${String(rowNumber)}: another customer already has this ${String(column)}`,
  },
) {}

/** A sheet with headers and no customer under them. */
export class CustomerImportEmpty extends Failure.invalid<CustomerImportEmpty>()(
  'CustomerImportEmpty',
  CUSTOMER_IMPORT_EMPTY,
  where,
  { message: () => 'the sheet has no customers' },
) {}

/**
 * A sheet past the rows one request takes. Refused whole, before any row is
 * written, as a catalog sheet is (ADR 0084 §6).
 */
export class CustomerImportTooLarge extends Failure.invalid<CustomerImportTooLarge>()(
  'CustomerImportTooLarge',
  CUSTOMER_IMPORT_TOO_LARGE,
  { rows: Schema.Number, max: Schema.Number },
  {
    message: ({ rows, max }) =>
      `an import takes at most ${String(max)} customers; this one has ${String(rows)}`,
  },
) {}

/**
 * An opening balance for an account that has already moved. What a customer
 * owed before the vendor kept their book here is the account's **first**
 * line: written after a sale or a payment, it would be a debt with nothing to
 * say when it arose, and a second sheet would add it twice.
 */
export class CustomerOpeningAfterMovements extends Failure.conflict<CustomerOpeningAfterMovements>()(
  'CustomerOpeningAfterMovements',
  CUSTOMER_OPENING_AFTER_MOVEMENTS,
  where,
  {
    message: ({ rowNumber }) =>
      `row ${String(rowNumber)}: an opening balance is only an account's first movement`,
  },
) {}

/**
 * A price row naming a NIT or CUI none of the vendor's customers holds
 * (ADR 0088 §10): a price sheet sets prices, and never creates a customer.
 */
export class CustomerPriceCustomerUnknown extends Failure.notFound<CustomerPriceCustomerUnknown>()(
  'CustomerPriceCustomerUnknown',
  CUSTOMER_PRICE_CUSTOMER_UNKNOWN,
  where,
  {
    message: ({ rowNumber }) =>
      `row ${String(rowNumber)}: no customer has this NIT or CUI`,
  },
) {}

/**
 * A row with no price, taking off a product the customer has no price for
 * (ADR 0088 §10): nothing to take off, so nothing is written — a write would
 * move the list's revision under anybody editing it.
 */
export class CustomerPriceNotListed extends Failure.notFound<CustomerPriceNotListed>()(
  'CustomerPriceNotListed',
  CUSTOMER_PRICE_NOT_LISTED,
  where,
  {
    message: ({ rowNumber }) =>
      `row ${String(rowNumber)}: the customer has no price for this product`,
  },
) {}
