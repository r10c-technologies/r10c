import { permissionForUseCase } from '@entifix/authz';
import {
  EntityRepositoryFactoryTag,
  refuseRow,
  runSheetImport,
} from '@entifix/business';
import { currencyDigits, parseScaled, useCase } from '@entifix/core';
import { PublishedPriceReaderTag } from '@r10c/business-ts-catalog-contracts';
import { normalizeTaxId } from '@r10c/business-ts-tax-policy';
import { Effect, Schema } from 'effect';

import { Customer } from '../../entities/customer';
import { CustomerImport } from '../../entities/customer-import';
import {
  CUSTOMER_IMPORT_CELL_INVALID,
  CUSTOMER_IMPORT_DUPLICATE,
  CUSTOMER_PRICE_CUSTOMER_UNKNOWN,
  CUSTOMER_PRICE_NOT_LISTED,
  CustomerImportTooLarge,
} from '../../failures/customer-import-failures';
import { CustomerImportCommandsTag } from '../../ports/customer-import';
import {
  type CustomerPrice,
  MAX_CUSTOMER_PRICES,
} from '../../values/customer-price';
import {
  CUSTOMER_PRICE_COLUMNS,
  customerPriceRowKey,
  CustomerPriceRowSchema,
  type CustomerPriceSheetRow,
} from '../../values/customer-price-sheet';

/**
 * What `import-prices` accepts: the file's name, the locale its prices are
 * written in, the rows read and those that could not be.
 */
export const ImportCustomerPricesPayload = Schema.Struct({
  fileName: Schema.String,
  /** How the sheet writes a decimal: `1.250,50` in `es`, `1,250.50` in `en`. */
  locale: Schema.Literals(['es', 'en']),
  rows: Schema.Array(CustomerPriceRowSchema),
  unread: Schema.optional(
    Schema.Array(
      Schema.Struct({
        rowNumber: Schema.Int,
        code: Schema.Literals([CUSTOMER_IMPORT_CELL_INVALID]),
        column: Schema.Literals(CUSTOMER_PRICE_COLUMNS),
      }),
    ),
  ),
});
export type ImportCustomerPricesPayload =
  typeof ImportCustomerPricesPayload.Type;

export interface ImportCustomerPricesInput {
  readonly organizationId: string;
  /** The request's `Idempotency-Key`: the import's id and every row's claim root. */
  readonly key: string;
  readonly at: Date;
  /** `sales.importMaxRows`, read by the shell from configuration. */
  readonly maxRows: number;
  readonly payload: ImportCustomerPricesPayload;
}

/** The codes `set-prices` refuses a list with, row by row (ADR 0088 §2). */
const CUSTOMER_PRICES_INVALID = 'customerPricesInvalid';
const CUSTOMER_RETIRED = 'customerRetired';
const STALE_REVISION = 'staleRevision';

/**
 * Load customers' own prices from a sheet of `NIT | SKU | Precio`
 * ([ADR 0088 §10](../../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)),
 * on the sheet import every importer shares (entifix ADR 0037).
 *
 * **A row is asked what `set-prices` asks of a list**: the SKU resolves
 * through the published projection, by the vendor's own code, so a product
 * nobody publishes has no price to beat and is refused `customerPricesInvalid`
 * — never read from the catalog's store, which is another slice's. A list
 * past its length is refused the same way.
 *
 * **A row with no price takes the product off the list**, and is refused
 * `customerPriceNotListed` when the list has no price for it. Each row is one
 * unit, the customer's whole list written at the revision it was read at and
 * claimed by `<key>:<row>`, so a resubmitted sheet writes nothing twice and a
 * list moved under it is refused `staleRevision` rather than overwritten.
 *
 * The record is a `CustomerImport` whose `sheet` is `prices`: a price added
 * counts as created, one changed or taken off as updated.
 */
@useCase({
  entity: CustomerImport,
  key: 'import-prices',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:customer-import.useCases.importPrices',
  payload: ImportCustomerPricesPayload,
  form: 'customer-price-import',
  errors: [CustomerImportTooLarge],
})
export class ImportCustomerPricesUC {
  static run(input: ImportCustomerPricesInput) {
    return Effect.gen(function* () {
      const { organizationId, key, at, payload } = input;
      const commands = yield* CustomerImportCommandsTag;
      const published = yield* PublishedPriceReaderTag;
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, { organizationId });

      const importRow = (row: CustomerPriceSheetRow, rowKey: string) =>
        Effect.gen(function* () {
          const taxId = normalizeTaxId(row.taxId);
          const sku = row.sku.trim();
          if (taxId === '')
            return refuseRow(CUSTOMER_IMPORT_CELL_INVALID, 'taxId');
          if (sku === '') return refuseRow(CUSTOMER_IMPORT_CELL_INVALID, 'sku');
          if (
            payload.rows.some(
              other =>
                other.rowNumber < row.rowNumber &&
                customerPriceRowKey(other) === customerPriceRowKey(row),
            )
          )
            return refuseRow(CUSTOMER_IMPORT_DUPLICATE, 'sku');

          const customer = (yield* customers.load<Customer>({
            filtering: [{ property: 'taxId', operator: 'eq', value: taxId }],
            pageSize: 1,
          })).items[0];
          if (customer === undefined)
            return refuseRow(CUSTOMER_PRICE_CUSTOMER_UNKNOWN, 'taxId');
          if (customer.status !== 'active')
            return refuseRow(CUSTOMER_RETIRED, 'taxId');

          const price = yield* published.bySku(organizationId, sku);
          if (price === undefined)
            return refuseRow(CUSTOMER_PRICES_INVALID, 'sku');

          const listed: readonly CustomerPrice[] = (customer.prices ?? []).map(
            ({ offeringId, amount }) => ({ offeringId, amount }),
          );
          const held = listed.some(one => one.offeringId === price.offeringId);
          let prices: readonly CustomerPrice[];
          if (row.price === undefined) {
            if (!held) return refuseRow(CUSTOMER_PRICE_NOT_LISTED, 'price');
            prices = listed.filter(one => one.offeringId !== price.offeringId);
          } else {
            // A currency no runtime knows has no minor unit to scale by.
            const digits = currencyDigits(price.currency);
            if (digits === undefined)
              return refuseRow(CUSTOMER_PRICES_INVALID, 'sku');
            const amount = parseScaled(row.price, digits, payload.locale);
            if (amount === undefined || amount <= 0)
              return refuseRow(CUSTOMER_IMPORT_CELL_INVALID, 'price');
            prices = held
              ? listed.map(one =>
                  one.offeringId === price.offeringId
                    ? { ...one, amount }
                    : one,
                )
              : [...listed, { offeringId: price.offeringId, amount }];
            if (prices.length > MAX_CUSTOMER_PRICES)
              return refuseRow(CUSTOMER_PRICES_INVALID, 'price');
          }

          const outcome = yield* commands.priceRow(organizationId, rowKey, {
            customerId: String(customer.id),
            revision: customer.revision,
            prices,
            change: held || row.price === undefined ? 'update' : 'create',
          });
          // The list moved since it was read — or another attempt at this
          // sheet moved it, which the run reads the claim again for.
          return outcome === 'changed'
            ? refuseRow(STALE_REVISION, 'taxId')
            : outcome;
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
      record.sheet = 'prices';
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

/** The permission this use case derives. Import it; never retype the verb. */
export const IMPORT_CUSTOMER_PRICES = permissionForUseCase(
  ImportCustomerPricesUC,
);
