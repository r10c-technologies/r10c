import { permissionForUseCase } from '@entifix/authz';
import {
  EntityRepositoryFactoryTag,
  refuseRow,
  runSheetImport,
} from '@entifix/business';
import { foldText, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { Customer } from '../../entities/customer';
import { CustomerImport } from '../../entities/customer-import';
import {
  CUSTOMER_IMPORT_DUPLICATE,
  CUSTOMER_OPENING_AFTER_MOVEMENTS,
  CustomerImportTooLarge,
} from '../../failures/customer-import-failures';
import {
  CustomerImportCommandsTag,
  type ImportedCustomer,
} from '../../ports/customer-import';
import { CustomerLedgerTag } from '../../ports/customer-ledger';
import {
  CUSTOMER_IMPORT_COLUMNS,
  CUSTOMER_IMPORT_READ_REFUSALS,
  type CustomerImportRow,
  CustomerImportRowSchema,
  customerRowRefusal,
  customerRowTaxId,
  openingDateOf,
} from '../../values/customer-import-sheet';

/**
 * What `import` accepts: the file's name for the record, the rows the sheet
 * held that could be read, and those that could not. A row read is checked
 * again here; one unread was never a row, so all the record can do is count
 * it rejected — and only under the one code reading a cell makes, so a body
 * cannot put words on the record (ADR 0084 §2, #786).
 */
export const ImportCustomersPayload = Schema.Struct({
  fileName: Schema.String,
  rows: Schema.Array(CustomerImportRowSchema),
  unread: Schema.optional(
    Schema.Array(
      Schema.Struct({
        rowNumber: Schema.Int,
        code: Schema.Literals(CUSTOMER_IMPORT_READ_REFUSALS),
        column: Schema.Literals(CUSTOMER_IMPORT_COLUMNS),
      }),
    ),
  ),
});
export type ImportCustomersPayload = typeof ImportCustomersPayload.Type;

/** Everything an import is run with that is not in its body. */
export interface ImportCustomersInput {
  readonly organizationId: string;
  /**
   * The request's `Idempotency-Key`: the import's id, and with each row's
   * number the claim that row is written under.
   */
  readonly key: string;
  readonly at: Date;
  /** `sales.importMaxRows`, read by the shell from configuration. */
  readonly maxRows: number;
  readonly payload: ImportCustomersPayload;
}

/** The codes a row is refused with that its unit, not its cells, decides. */
const ACCOUNT_CURRENCY_MISMATCH = 'accountCurrencyMismatch';
const STALE_REVISION = 'staleRevision';

/** A customer as a row leaves it: a new one, or the stored one changed. */
const customerOf = (row: CustomerImportRow, stored: Customer | undefined) => {
  const customer = stored ?? new Customer(row.name.trim());
  if (stored === undefined) customer.id = globalThis.crypto.randomUUID();
  customer.name = row.name.trim();
  // A stored customer is only ever found by the row's own tax id, so a row
  // with none is always a new consumidor final.
  const taxId = customerRowTaxId(row);
  customer.taxIdType =
    taxId === undefined ? 'cf' : (row.taxIdType as Customer['taxIdType']);
  customer.taxId = taxId;
  // A cell the row leaves empty keeps what the customer has (ADR 0084 §8).
  if (row.phone !== undefined) customer.phone = row.phone.trim();
  if (row.email !== undefined) customer.email = row.email.trim();
  return customer;
};

/**
 * Load a vendor's customers from a sheet
 * ([ADR 0088 §8](../../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)):
 * who they are, how much credit each one has, and what each one owed before
 * the vendor kept their book here.
 *
 * **Every row is asked what a save would ask**, through the same pure rules
 * (`customerRowRefusal`), whatever the browser's preview said. A refused row
 * is reported on the import's record with its `errors` code and never ends
 * the run; a store that fails ends it, and resubmitting the same sheet under
 * the same key resumes where it stopped.
 *
 * **A tax id decides between a create and an update.** A row whose NIT or CUI
 * names a customer of the vendor changes that customer — its name, phone and
 * email, never its prices or its status — and sets its limit. A row with none
 * creates a customer, refused `customerImportDuplicate` when one of the same
 * name exists: which of two same-named customers a sheet means is not
 * something to guess.
 *
 * **An opening balance is the account's first line**, dated when it arose so
 * the statement ages it rightly, and refused on an account that has moved.
 *
 * `unbound`: the back office reaches it only through its wizard (`form`).
 */
@useCase({
  entity: CustomerImport,
  key: 'import',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:customer-import.useCases.import',
  payload: ImportCustomersPayload,
  form: 'customer-import',
  errors: [CustomerImportTooLarge],
})
export class ImportCustomersUC {
  static run(input: ImportCustomersInput) {
    return Effect.gen(function* () {
      const { organizationId, key, at, payload } = input;
      const commands = yield* CustomerImportCommandsTag;
      const ledger = yield* CustomerLedgerTag;
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, { organizationId });

      /** The first customer a member names, or nothing. */
      const firstBy = (property: 'taxId' | 'name', value: string) =>
        Effect.map(
          customers.load<Customer>({
            filtering: [{ property, operator: 'eq', value }],
            pageSize: 1,
          }),
          ({ items }) => items[0],
        );

      /** A row checked as a save would check it, and written as one unit. */
      const importRow = (row: CustomerImportRow, rowKey: string) =>
        Effect.gen(function* () {
          const refused = customerRowRefusal(row, at);
          if (refused !== undefined)
            return refuseRow(refused.code, refused.column);

          const taxId = customerRowTaxId(row);
          const repeated = payload.rows.some(
            other =>
              other.rowNumber < row.rowNumber &&
              (taxId === undefined
                ? customerRowTaxId(other) === undefined &&
                  foldText(other.name) === foldText(row.name)
                : customerRowTaxId(other) === taxId),
          );
          if (repeated)
            return refuseRow(
              CUSTOMER_IMPORT_DUPLICATE,
              taxId === undefined ? 'name' : 'taxId',
            );
          const stored =
            taxId === undefined ? undefined : yield* firstBy('taxId', taxId);
          // ⚠️ The customer may be this very row, written by another attempt
          // at the same sheet since its claim was read: the run looks for the
          // claim again before it reports the refusal (the race ADR 0084 §6
          // measured).
          if (
            stored === undefined &&
            (yield* firstBy('name', row.name.trim())) !== undefined
          )
            return refuseRow(CUSTOMER_IMPORT_DUPLICATE, 'name');

          const currency = row.currency as string;
          const account =
            stored === undefined
              ? undefined
              : yield* ledger.account(organizationId, String(stored.id));
          if (
            account !== undefined &&
            (row.creditLimit !== undefined ||
              row.openingBalance !== undefined) &&
            account.currency !== currency
          )
            return refuseRow(ACCOUNT_CURRENCY_MISMATCH, 'currency');
          if (
            row.openingBalance !== undefined &&
            account !== undefined &&
            account.version > 0
          )
            return refuseRow(
              CUSTOMER_OPENING_AFTER_MOVEMENTS,
              'openingBalance',
            );

          const imported: ImportedCustomer = {
            customer: customerOf(row, stored),
            change: stored === undefined ? 'create' : 'update',
            ...(row.creditLimit === undefined
              ? {}
              : { limit: { creditLimit: row.creditLimit, currency } }),
            ...(row.openingBalance === undefined
              ? {}
              : {
                  opening: {
                    amount: row.openingBalance,
                    currency,
                    at: openingDateOf(row, at),
                  },
                }),
          };
          const outcome = yield* commands.importRow(
            organizationId,
            rowKey,
            imported,
          );
          if (typeof outcome !== 'string') return outcome;
          return outcome === 'changed'
            ? refuseRow(STALE_REVISION, 'name')
            : outcome === 'currencyMismatch'
              ? refuseRow(ACCOUNT_CURRENCY_MISMATCH, 'currency')
              : refuseRow(CUSTOMER_OPENING_AFTER_MOVEMENTS, 'openingBalance');
        });

      const result = yield* runSheetImport({
        key,
        rows: payload.rows,
        unread: payload.unread ?? [],
        maxRows: input.maxRows,
        tooLarge: (rows, max) => new CustomerImportTooLarge({ rows, max }),
        claimed: rowKey => commands.claimed(organizationId, rowKey),
        importRow,
      });

      const record = new CustomerImport(payload.fileName);
      record.id = key;
      record.importedAt = at;
      record.rowCount = result.rowCount;
      record.createdCount = result.written.filter(
        ({ change }) => change === 'create',
      ).length;
      record.updatedCount = result.written.filter(
        ({ change }) => change === 'update',
      ).length;
      record.rejectedCount = result.rejections.length;
      record.rejections =
        result.rejections.length === 0 ? undefined : result.rejections;
      record.status = result.status;
      return yield* commands.record(organizationId, record);
    });
  }
}

/**
 * The permission this use case derives. Import it; never retype the verb — the
 * source scan checks it against the grant table.
 */
export const IMPORT_CUSTOMERS = permissionForUseCase(ImportCustomersUC);
