import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  present,
  vendorBearer,
} from '../support/lab';

/**
 * Customers' own prices from a sheet of `NIT | SKU | Precio`, on the real
 * fleet (ADR 0088 §10): a SKU resolved through the published projection, each
 * row one unit claimed in `sales_<organizationId>`, a resubmitted sheet
 * writing once, a burst over one customer leaving one price, and a row with
 * no price taking the product off.
 */
afterAll(closeMongo);

const SALES_DB = `sales_${HARDWARE.organizationId}`;
const TACO = offeringIdOf(HARDWARE, 'taco-fisher');
const TACO_SKU = 'TACO-FISHER';

const key = () => `"${randomBytes(16).toString('hex')}"`;

/** A NIT whose check character matches its body, as SAT computes it. */
const nit = () => {
  const body = String(
    10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999),
  );
  const sum = [...body]
    .reverse()
    .reduce((total, digit, at) => total + Number(digit) * (at + 2), 0);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'K' : String(check)}`;
};

interface ImportRecord {
  readonly id: string;
  readonly sheet: string;
  readonly status: string;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly rejections?: readonly {
    readonly rowNumber: number;
    readonly code: string;
    readonly column?: string;
  }[];
}

const post = async (
  verb: 'import' | 'import-prices',
  idempotencyKey: string,
  body: unknown,
): Promise<ImportRecord> => {
  const res = await fetch(`${FLEET.sales}/api/customer-import/${verb}`, {
    method: 'POST',
    headers: {
      authorization: await vendorBearer(HARDWARE.organizationId),
      'content-type': 'application/json',
      'idempotency-key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: ImportRecord }).data;
};

/** A new customer of the hardware store's, by a fresh NIT. */
const newCustomer = async () => {
  const taxId = nit();
  await post('import', key(), {
    fileName: 'clientes.csv',
    rows: [{ rowNumber: 2, name: `Precio ${taxId}`, taxIdType: 'nit', taxId }],
  });
  return taxId;
};

const pricesOf = async (taxId: string) => {
  const stored = present(
    (await (await mongo(SALES_DB)).collection('customer').findOne({ taxId })) ??
      undefined,
    `the customer ${taxId}`,
  );
  return (
    (stored['prices'] as
      { offeringId: string; amount: number }[] | undefined) ?? []
  ).map(({ offeringId, amount }) => ({ offeringId, amount }));
};

const priceSheet = (
  rows: readonly { taxId: string; sku: string; price?: string }[],
) => ({
  fileName: 'precios.csv',
  locale: 'en',
  rows: rows.map((row, at) => ({ rowNumber: at + 2, ...row })),
});

it('sets a price by NIT and SKU once per key, and takes it off with an empty cell', async () => {
  const taxId = await newCustomer();
  const sheetKey = key();
  const sheet = priceSheet([{ taxId, sku: TACO_SKU, price: '8.50' }]);

  const first = await post('import-prices', sheetKey, sheet);
  const again = await post('import-prices', sheetKey, sheet);

  expect(first).toMatchObject({
    sheet: 'prices',
    status: 'completed',
    createdCount: 1,
  });
  expect(again).toEqual(first);
  expect(await pricesOf(taxId)).toEqual([{ offeringId: TACO, amount: 850 }]);

  const off = await post(
    'import-prices',
    key(),
    priceSheet([{ taxId, sku: TACO_SKU }]),
  );
  expect(off).toMatchObject({ updatedCount: 1, status: 'completed' });
  expect(await pricesOf(taxId)).toEqual([]);
});

it('refuses a customer it does not know and a SKU nobody publishes, row by row', async () => {
  const taxId = await newCustomer();

  const record = await post(
    'import-prices',
    key(),
    priceSheet([
      { taxId: nit(), sku: TACO_SKU, price: '1' },
      { taxId, sku: 'NO-SUCH-SKU', price: '1' },
      { taxId, sku: TACO_SKU, price: 'free' },
    ]),
  );

  expect(record.status).toBe('partial');
  expect(record.rejections).toEqual([
    { rowNumber: 2, code: 'customerPriceCustomerUnknown', column: 'taxId' },
    { rowNumber: 3, code: 'customerPricesInvalid', column: 'sku' },
    { rowNumber: 4, code: 'customerImportCellInvalid', column: 'price' },
  ]);
  expect(await pricesOf(taxId)).toEqual([]);
});

it('leaves one price after a burst of sheets over one customer', async () => {
  const taxId = await newCustomer();

  const answers = await Promise.all(
    Array.from({ length: 6 }, (_, at) =>
      post(
        'import-prices',
        key(),
        priceSheet([{ taxId, sku: TACO_SKU, price: String(10 + at) }]),
      ),
    ),
  );

  // Each sheet either wrote or found the list moved under it — never both
  // writing over a list it did not read.
  for (const answer of answers) {
    const refused = answer.rejections ?? [];
    expect(answer.createdCount + answer.updatedCount + refused.length).toBe(1);
    for (const one of refused) expect(one.code).toBe('staleRevision');
  }
  const written = await pricesOf(taxId);
  expect(written).toHaveLength(1);
  expect(written[0]?.offeringId).toBe(TACO);
});
