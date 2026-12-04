import { EntityRepositoryFactoryTag } from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { PublishedPriceReaderTag } from '@r10c/business-ts-catalog-contracts';
import { makeScriptedPublishedPriceReader } from '@r10c/business-ts-catalog-contracts/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import type { CustomerImport } from '../../entities/customer-import/index.js';
import {
  CUSTOMER_PRICE_CUSTOMER_UNKNOWN,
  CustomerImportTooLarge,
} from '../../failures/customer-import-failures.js';
import { CustomerImportCommandsTag } from '../../ports/customer-import.js';
import { makeInMemoryCustomerImportCommands } from '../../testing/in-memory-customer-import.js';
import { CustomerPriceRow } from '../../values/customer-price.js';
import type { CustomerPriceSheetRow } from '../../values/customer-price-sheet.js';
import {
  IMPORT_CUSTOMER_PRICES,
  type ImportCustomerPricesPayload,
  ImportCustomerPricesUC,
} from './import-customer-prices.uc.js';

const TODAY = new Date('2026-12-03T15:00:00.000Z');

/** The published offerings, by SKU: the hardware store's and a stranger's. */
const PUBLISHED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'TOR-14': { offeringId: 'o-tor', currency: 'GTQ' },
  'CAB-2': { offeringId: 'o-cab', currency: 'GTQ' },
  'YEN-1': { offeringId: 'o-yen', currency: 'JPY' },
  'ODD-1': { offeringId: 'o-odd', currency: 'ZZZ' },
};

const recordOf = (sku: string) => {
  const found = PUBLISHED[sku];
  return found === undefined
    ? undefined
    : {
        ...found,
        vendorId: 'org-1',
        name: sku,
        amount: 2_000,
        specificationId: 's-1',
        specificationVersion: 1,
        saleUnit: 'UN',
        quantityStep: 1,
        quantityMinimum: 1,
        pricePer: 1,
      };
};

const customer = (
  id: string,
  taxId: string,
  extra: Partial<Pick<Customer, 'status' | 'prices'>> = {},
) =>
  Object.assign(new Customer(`Cliente ${id}`), {
    id,
    revision: 1,
    taxIdType: 'nit',
    taxId,
    ...extra,
  }) as Customer;

const world = (seeded: readonly Customer[]) => {
  const memory = makeInMemoryCustomerImportCommands();
  for (const one of seeded) memory.seed('org-1', one);
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(makeInMemoryEntityRepository([...seeded])),
    } as never),
    Layer.succeed(CustomerImportCommandsTag, memory),
    Layer.succeed(
      PublishedPriceReaderTag,
      makeScriptedPublishedPriceReader(lookup => {
        const record = 'sku' in lookup ? recordOf(lookup.sku) : undefined;
        return record === undefined ? { status: 200 } : { status: 200, record };
      }),
    ),
  );
  const run = (
    payload: ImportCustomerPricesPayload,
    key = 'imp-1',
    maxRows = 20,
  ) =>
    ImportCustomerPricesUC.run({
      organizationId: 'org-1',
      key,
      at: TODAY,
      maxRows,
      payload,
    }).pipe(Effect.provide(layer)) as Effect.Effect<CustomerImport, unknown>;
  return { memory, run };
};

const sheet = (
  rows: readonly CustomerPriceSheetRow[],
  unread?: ImportCustomerPricesPayload['unread'],
): ImportCustomerPricesPayload => ({
  fileName: 'precios.csv',
  locale: 'es',
  rows,
  ...(unread === undefined ? {} : { unread }),
});

const pricesOf = (found: Customer | undefined) =>
  (found?.prices ?? []).map(({ offeringId, amount }) => ({
    offeringId,
    amount,
  }));

describe('import customer prices', () => {
  it('derives its permission from the verb', () => {
    expect(IMPORT_CUSTOMER_PRICES).toBe(
      'sales-management:customer-import:import-prices',
    );
  });

  it('adds, changes and takes off prices by NIT and SKU, scaled by the product’s currency', async () => {
    const { memory, run } = world([
      customer('c-1', '576937K', {
        prices: [
          new CustomerPriceRow('o-tor', 1_000),
          new CustomerPriceRow('o-cab', 900),
        ],
      }),
      customer('c-2', '1234567'),
      customer('c-3', '7654321', {
        prices: [new CustomerPriceRow('o-tor', 1_500)],
      }),
    ]);

    const record = await Effect.runPromise(
      run(
        sheet([
          { rowNumber: 2, taxId: '576937-k', sku: 'CAB-2', price: '8,50' },
          { rowNumber: 3, taxId: '1234567', sku: ' YEN-1 ', price: '1.250' },
          { rowNumber: 4, taxId: '7654321', sku: 'TOR-14' },
        ]),
      ),
    );

    expect(record).toMatchObject({
      sheet: 'prices',
      status: 'completed',
      rowCount: 3,
      createdCount: 1,
      updatedCount: 2,
      rejectedCount: 0,
    });
    expect(pricesOf(memory.customer('org-1', 'c-1'))).toEqual([
      { offeringId: 'o-tor', amount: 1_000 },
      { offeringId: 'o-cab', amount: 850 },
    ]);
    // A yen has no minor unit: 1.250 in `es` is a thousand two hundred fifty.
    expect(pricesOf(memory.customer('org-1', 'c-2'))).toEqual([
      { offeringId: 'o-yen', amount: 1_250 },
    ]);
    expect(pricesOf(memory.customer('org-1', 'c-3'))).toEqual([]);

    // Resubmitted, it writes nothing twice and reports as the first did.
    const again = await Effect.runPromise(
      run(
        sheet([
          { rowNumber: 2, taxId: '576937-k', sku: 'CAB-2', price: '8,50' },
          { rowNumber: 3, taxId: '1234567', sku: 'YEN-1', price: '1.250' },
          { rowNumber: 4, taxId: '7654321', sku: 'TOR-14' },
        ]),
      ),
    );
    expect(again).toBe(record);
  });

  it('refuses each row a list would be refused for, and counts the unread', async () => {
    const full = Array.from(
      { length: 200 },
      (_, at) => new CustomerPriceRow(`o-${String(at)}`, 100),
    );
    const { memory, run } = world([
      customer('c-1', '576937K'),
      customer('c-2', '1111111', { status: 'retired' }),
      customer('c-3', '2222222', { prices: full }),
    ]);

    const record = await Effect.runPromise(
      run(
        sheet(
          [
            { rowNumber: 2, taxId: '9999999', sku: 'TOR-14', price: '1' },
            { rowNumber: 3, taxId: '1111111', sku: 'TOR-14', price: '1' },
            { rowNumber: 4, taxId: '576937K', sku: 'NADA', price: '1' },
            { rowNumber: 5, taxId: '576937K', sku: 'TOR-14', price: 'gratis' },
            { rowNumber: 6, taxId: '576937K', sku: 'CAB-2', price: '0' },
            { rowNumber: 7, taxId: '2222222', sku: 'TOR-14', price: '1' },
            { rowNumber: 8, taxId: ' ', sku: 'TOR-14', price: '1' },
            { rowNumber: 9, taxId: '576937K', sku: ' ', price: '1' },
            { rowNumber: 10, taxId: '576937K', sku: 'YEN-1', price: '5' },
            { rowNumber: 11, taxId: '576937-k', sku: 'YEN-1', price: '6' },
            { rowNumber: 13, taxId: '576937K', sku: 'ODD-1', price: '6' },
            { rowNumber: 14, taxId: '576937K', sku: 'yen-1', price: '6' },
            { rowNumber: 15, taxId: '2222222', sku: 'CAB-2' },
          ],
          [{ rowNumber: 12, code: 'customerImportCellInvalid', column: 'sku' }],
        ),
      ),
    );

    expect(record.status).toBe('partial');
    expect(record.rejections).toEqual([
      { rowNumber: 2, code: CUSTOMER_PRICE_CUSTOMER_UNKNOWN, column: 'taxId' },
      { rowNumber: 3, code: 'customerRetired', column: 'taxId' },
      { rowNumber: 4, code: 'customerPricesInvalid', column: 'sku' },
      { rowNumber: 5, code: 'customerImportCellInvalid', column: 'price' },
      { rowNumber: 6, code: 'customerImportCellInvalid', column: 'price' },
      { rowNumber: 7, code: 'customerPricesInvalid', column: 'price' },
      { rowNumber: 8, code: 'customerImportCellInvalid', column: 'taxId' },
      { rowNumber: 9, code: 'customerImportCellInvalid', column: 'sku' },
      { rowNumber: 11, code: 'customerImportDuplicate', column: 'sku' },
      { rowNumber: 12, code: 'customerImportCellInvalid', column: 'sku' },
      { rowNumber: 13, code: 'customerPricesInvalid', column: 'sku' },
      // A SKU is the catalog's exact code: `yen-1` is not `YEN-1`.
      { rowNumber: 14, code: 'customerPricesInvalid', column: 'sku' },
      { rowNumber: 15, code: 'customerPriceNotListed', column: 'price' },
    ]);
    expect(pricesOf(memory.customer('org-1', 'c-1'))).toEqual([
      { offeringId: 'o-yen', amount: 5 },
    ]);
  });

  it('refuses a list that moved since it was read', async () => {
    const seeded = customer('c-1', '576937K');
    const { memory, run } = world([seeded]);
    // A save between the read and the write: the store is a revision ahead.
    memory.seed(
      'org-1',
      Object.assign(customer('c-1', '576937K'), { revision: 2 }),
    );

    const record = await Effect.runPromise(
      run(
        sheet([{ rowNumber: 2, taxId: '576937K', sku: 'TOR-14', price: '1' }]),
      ),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'staleRevision', column: 'taxId' },
    ]);
  });

  it('refuses a sheet past the cap whole', async () => {
    const { run } = world([]);
    const failure = await Effect.runPromise(
      Effect.flip(
        run(
          sheet([{ rowNumber: 2, taxId: '1', sku: 'TOR-14', price: '1' }]),
          'imp-2',
          0,
        ),
      ),
    );
    expect(failure).toBeInstanceOf(CustomerImportTooLarge);
  });
});
