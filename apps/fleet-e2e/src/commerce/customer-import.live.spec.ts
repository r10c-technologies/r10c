import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  vendorBearer,
} from '../support/lab';
import { MAILBOX, mailsFor, mailText } from '../support/mail';

/**
 * A vendor's customers loaded from a sheet, and a statement mailed, on the
 * real fleet (ADR 0088 §8–§9): every row its own unit in
 * `sales_<organizationId>`, an opening balance aged from the day the sheet
 * says it arose, a resubmitted sheet and a burst of the same sheet writing
 * once, an opening refused on an account that has moved, and the statement
 * landing in the customer's inbox once per key.
 */
afterAll(closeMongo);

const SALES_DB = `sales_${HARDWARE.organizationId}`;
const DAY = 86_400_000;

/** A fresh `Idempotency-Key`, as an RFC 9651 String. */
const key = () => `"${randomBytes(16).toString('hex')}"`;
/** A word no earlier run used, so a rerun on a kept lab starts clean. */
const fresh = () => randomBytes(4).toString('hex');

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

/** `YYYY-MM-DD`, `days` before today. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

const bearer = () => vendorBearer(HARDWARE.organizationId);

interface ImportRecord {
  readonly id: string;
  readonly status: string;
  readonly rowCount: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly rejectedCount: number;
  readonly rejections?: readonly {
    readonly rowNumber: number;
    readonly code: string;
    readonly column?: string;
  }[];
}

const importSheet = async (
  idempotencyKey: string,
  rows: readonly Record<string, unknown>[],
): Promise<ImportRecord> => {
  const res = await fetch(`${FLEET.sales}/api/customer-import/import`, {
    method: 'POST',
    headers: {
      authorization: await bearer(),
      'content-type': 'application/json',
      'idempotency-key': idempotencyKey,
    },
    body: JSON.stringify({ fileName: 'clientes.csv', rows }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: ImportRecord }).data;
};

/** The vendor's customers by name, straight from their `sales` store. */
const customersNamed = async (name: string) =>
  (await mongo(SALES_DB))
    .collection('customer')
    .find({ name })
    .project<{ id: string; revision?: number }>({ _id: 0 })
    .toArray();

const statementOf = async (customerId: string) => {
  const res = await fetch(
    `${FLEET.sales}/api/customer/${customerId}/statement`,
    { headers: { authorization: await bearer() } },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    readonly balance: number;
    readonly creditLimit: number;
    readonly aging: Readonly<Record<string, number>>;
    readonly movements: readonly {
      readonly kind: string;
      readonly amount: number;
    }[];
  };
};

describe('importing customers from a sheet', () => {
  const run = fresh();
  const owing = `Constructora ${run}`;
  const walkIn = `Taller ${run}`;
  const owingNit = nit();
  const email = `compras-${run}@cliente.test`;
  const sheetKey = key();
  const rows = [
    {
      rowNumber: 2,
      name: owing,
      taxIdType: 'nit',
      taxId: owingNit,
      email,
      currency: 'GTQ',
      creditLimit: 500_000,
      openingBalance: 125_000,
      openingDate: daysAgo(75),
    },
    { rowNumber: 3, name: walkIn },
    { rowNumber: 4, name: `Sin correo ${run}`, email: 'no-es-correo' },
    // The browser would have refused this; the service asks again.
    { rowNumber: 5, name: walkIn },
  ];

  it('writes each row as one unit and reports the rows it refused', async () => {
    const record = await importSheet(sheetKey, rows);

    expect(record).toMatchObject({
      status: 'partial',
      rowCount: 4,
      createdCount: 2,
      updatedCount: 0,
      rejectedCount: 2,
      rejections: [
        { rowNumber: 4, code: 'customerImportCellInvalid', column: 'email' },
        { rowNumber: 5, code: 'customerImportDuplicate', column: 'name' },
      ],
    });
    expect(await customersNamed(walkIn)).toHaveLength(1);
  });

  it('loads the opening balance as the account’s first line, aged from its day', async () => {
    const [customer] = await customersNamed(owing);
    const read = await statementOf(String(customer?.id));

    expect(read.balance).toBe(125_000);
    expect(read.creditLimit).toBe(500_000);
    expect(read.aging['days61to90']).toBe(125_000);
    expect(read.movements).toEqual([
      expect.objectContaining({ kind: 'opening', amount: 125_000 }),
    ]);
  });

  it('answers a resubmitted sheet with its first record, writing nothing again', async () => {
    const again = await importSheet(sheetKey, rows);

    expect(again).toMatchObject({ createdCount: 2, rejectedCount: 2 });
    expect(await customersNamed(walkIn)).toHaveLength(1);
    const [customer] = await customersNamed(owing);
    expect((await statementOf(String(customer?.id))).movements).toHaveLength(1);
  });

  it('writes one record and one customer for a burst of the same sheet', async () => {
    const name = `Ferretería ${fresh()}`;
    const burstKey = key();
    const sheet = [{ rowNumber: 2, name }];

    const records = await Promise.all(
      Array.from({ length: 8 }, () => importSheet(burstKey, sheet)),
    );

    expect(new Set(records.map(record => record.id))).toEqual(
      new Set([JSON.parse(burstKey) as string]),
    );
    for (const record of records) expect(record.createdCount).toBe(1);
    expect(await customersNamed(name)).toHaveLength(1);
    expect(
      await (
        await mongo(SALES_DB)
      )
        .collection('customer-import')
        .countDocuments({ id: JSON.parse(burstKey) as string }),
    ).toBe(1);
  });

  it('updates a customer its NIT names, and refuses a second opening balance', async () => {
    const renamed = `${owing} S.A.`;
    const record = await importSheet(key(), [
      {
        rowNumber: 2,
        name: renamed,
        taxIdType: 'nit',
        taxId: owingNit,
        currency: 'GTQ',
        creditLimit: 600_000,
      },
    ]);
    const twice = await importSheet(key(), [
      {
        rowNumber: 2,
        name: renamed,
        taxIdType: 'nit',
        taxId: owingNit,
        currency: 'GTQ',
        openingBalance: 9_000,
      },
    ]);

    expect(record).toMatchObject({ createdCount: 0, updatedCount: 1 });
    expect(twice.rejections).toEqual([
      {
        rowNumber: 2,
        code: 'customerOpeningAfterMovements',
        column: 'openingBalance',
      },
    ]);
    const [customer] = await customersNamed(renamed);
    const read = await statementOf(String(customer?.id));
    expect(read.creditLimit).toBe(600_000);
    expect(read.balance).toBe(125_000);
  });
});

describe('mailing a statement', () => {
  it.runIf(MAILBOX !== undefined)(
    'lands in the customer’s inbox once per key, and is refused without an address',
    async () => {
      const run = fresh();
      const email = `estado-${run}@cliente.test`;
      await importSheet(key(), [
        {
          rowNumber: 2,
          name: `Vidriería ${run}`,
          email,
          currency: 'GTQ',
          openingBalance: 4_500,
        },
        { rowNumber: 3, name: `Sin correo ${run}` },
      ]);
      const [withMail] = await customersNamed(`Vidriería ${run}`);
      const [without] = await customersNamed(`Sin correo ${run}`);
      const send = async (customerId: string, idempotencyKey: string) =>
        fetch(`${FLEET.sales}/api/customer/${customerId}/send-statement`, {
          method: 'POST',
          headers: {
            authorization: await bearer(),
            'content-type': 'application/json',
            'idempotency-key': idempotencyKey,
          },
          body: JSON.stringify({ language: 'es' }),
        });

      const once = key();
      const first = await send(String(withMail?.id), once);
      const second = await send(String(withMail?.id), once);
      const refused = await send(String(without?.id), key());

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { code: string }).code).toBe(
        'customerEmailMissing',
      );
      const mails = await eventually(
        () => mailsFor(email),
        found => found.length > 0,
        { what: `the statement mailed to ${email}` },
      );
      const text = await mailText(String(mails[0]?.ID));
      expect(text).toContain(`Vidriería ${run}`);
      expect(text).toMatch(/Saldo inicial — Q\s?45\.00/);
      // The second request under the same key answered the first's answer.
      await new Promise(resolve => setTimeout(resolve, 1_000));
      expect(await mailsFor(email)).toHaveLength(1);
    },
  );
});
