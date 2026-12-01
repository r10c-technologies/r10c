import { EntityRepositoryFactoryTag } from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { CustomerImportTooLarge } from '../../failures/customer-import-failures.js';
import {
  type CustomerImportCommands,
  CustomerImportCommandsTag,
  type CustomerRowRefused,
} from '../../ports/customer-import.js';
import { CustomerLedgerTag } from '../../ports/customer-ledger.js';
import { makeInMemoryCustomerImportCommands } from '../../testing/in-memory-customer-import.js';
import type { CustomerImportRow } from '../../values/customer-import-sheet.js';
import {
  IMPORT_CUSTOMERS,
  type ImportCustomersPayload,
  ImportCustomersUC,
} from './import-customers.uc.js';

const TODAY = new Date('2026-11-30T15:00:00.000Z');
const NIT = '576937-K';

const stored = (id: string, name: string, taxId?: string) =>
  Object.assign(new Customer(name), {
    id,
    revision: 1,
    ...(taxId === undefined ? {} : { taxIdType: 'nit', taxId }),
  }) as Customer;

/**
 * A vendor's book: the customers a form already saved — in the repository the
 * use case reads and in the store the commands write, as one Mongo database
 * would hold them — and the commands, which a spec may wrap.
 */
const world = (
  seeded: readonly Customer[] = [],
  wrap: (commands: CustomerImportCommands) => CustomerImportCommands = c => c,
) => {
  const memory = makeInMemoryCustomerImportCommands();
  for (const customer of seeded) memory.seed('org-1', customer);
  const customers = makeInMemoryEntityRepository([...seeded]);
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(customers),
    } as never),
    Layer.succeed(CustomerLedgerTag, memory.ledger),
    Layer.succeed(CustomerImportCommandsTag, wrap(memory)),
  );
  const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>;
  const input = (payload: ImportCustomersPayload, key = 'imp-1') => ({
    organizationId: 'org-1',
    key,
    at: TODAY,
    maxRows: 6,
    payload,
  });
  return {
    memory,
    run: (payload: ImportCustomersPayload, key?: string) =>
      Effect.runPromise(provided(ImportCustomersUC.run(input(payload, key)))),
    refused: (payload: ImportCustomersPayload) =>
      Effect.runPromise(
        Effect.flip(provided(ImportCustomersUC.run(input(payload)))),
      ),
  };
};

const sheet = (
  rows: readonly CustomerImportRow[],
  unread?: ImportCustomersPayload['unread'],
): ImportCustomersPayload => ({
  fileName: 'clientes.csv',
  rows,
  ...(unread === undefined ? {} : { unread }),
});

describe('import customers', () => {
  it('derives its permission from the verb', () => {
    expect(IMPORT_CUSTOMERS).toBe('sales-management:customer-import:import');
  });

  it('refuses a sheet past the cap whole, before writing anything', async () => {
    const { refused, memory } = world();
    const rows = Array.from({ length: 6 }, (_, at) => ({
      rowNumber: at + 2,
      name: `Cliente ${String(at)}`,
    }));

    const failure = await refused(
      sheet(rows, [
        { rowNumber: 9, code: 'customerImportCellInvalid', column: 'email' },
      ]),
    );

    expect(failure).toBeInstanceOf(CustomerImportTooLarge);
    expect(failure).toMatchObject({ rows: 7, max: 6 });
    expect(await Effect.runPromise(memory.claimed('org-1', 'imp-1:2'))).toBe(
      undefined,
    );
  });

  it('creates customers with a limit and an opening, and reports what it refused', async () => {
    const { run, memory } = world();

    const record = await run(
      sheet(
        [
          {
            rowNumber: 2,
            name: ' Constructora Sol ',
            taxIdType: 'nit',
            taxId: NIT,
            phone: ' 5555-0101 ',
            email: ' compras@example.com ',
            currency: 'GTQ',
            creditLimit: 500_000,
            openingBalance: 125_000,
            openingDate: '2026-09-16',
          },
          { rowNumber: 3, name: 'Taller Luna' },
          { rowNumber: 5, name: 'Sin correo', email: 'nope' },
        ],
        [{ rowNumber: 4, code: 'customerImportCellInvalid', column: 'email' }],
      ),
    );

    expect(record).toMatchObject({
      id: 'imp-1',
      fileName: 'clientes.csv',
      importedAt: TODAY,
      rowCount: 4,
      createdCount: 2,
      updatedCount: 0,
      rejectedCount: 2,
      status: 'partial',
      rejections: [
        { rowNumber: 4, code: 'customerImportCellInvalid', column: 'email' },
        { rowNumber: 5, code: 'customerImportCellInvalid', column: 'email' },
      ],
    });
    const claim = await Effect.runPromise(memory.claimed('org-1', 'imp-1:2'));
    const sol = memory.customer('org-1', String(claim?.customerId));
    expect(sol).toMatchObject({
      name: 'Constructora Sol',
      taxIdType: 'nit',
      taxId: '576937K',
      phone: '5555-0101',
      email: 'compras@example.com',
    });
    const movements = await Effect.runPromise(
      memory.ledger.movements('org-1', String(sol?.id)),
    );
    expect(movements[0]).toMatchObject({ kind: 'opening', amount: 125_000 });
    expect(movements[0]?.recordedAt.toISOString()).toBe(
      '2026-09-16T12:00:00.000Z',
    );
    const luna = await Effect.runPromise(memory.claimed('org-1', 'imp-1:3'));
    expect(memory.customer('org-1', String(luna?.customerId))).toMatchObject({
      taxIdType: 'cf',
      taxId: undefined,
    });
  });

  it('dates an opening with no date on the day of the import', async () => {
    const { run, memory } = world();

    await run(
      sheet([
        {
          rowNumber: 2,
          name: 'Taller Luna',
          currency: 'GTQ',
          openingBalance: 9_000,
        },
      ]),
    );

    const claim = await Effect.runPromise(memory.claimed('org-1', 'imp-1:2'));
    const movements = await Effect.runPromise(
      memory.ledger.movements('org-1', String(claim?.customerId)),
    );
    expect(movements[0]?.recordedAt).toEqual(TODAY);
  });

  it('answers a resubmitted sheet with what its first attempt wrote', async () => {
    const { run } = world();
    const payload = sheet([
      { rowNumber: 2, name: 'Taller Luna' },
      { rowNumber: 3, name: 'Vidriería Azul', taxIdType: 'nit', taxId: NIT },
    ]);

    const first = await run(payload);
    const again = await run(payload);

    expect(first).toMatchObject({ createdCount: 2, status: 'completed' });
    expect(first.rejections).toBeUndefined();
    expect(again).toMatchObject({ createdCount: 2, rejectedCount: 0 });
  });

  it('updates the customer a tax id names, and sets its limit', async () => {
    const { run, memory } = world([stored('k-1', 'Sol', '576937K')]);

    const record = await run(
      sheet([
        {
          rowNumber: 2,
          name: 'Constructora Sol',
          taxIdType: 'nit',
          taxId: NIT,
          currency: 'GTQ',
          creditLimit: 300_000,
        },
      ]),
    );

    expect(record).toMatchObject({ createdCount: 0, updatedCount: 1 });
    expect(memory.customer('org-1', 'k-1')).toMatchObject({
      name: 'Constructora Sol',
      revision: 2,
    });
    expect(
      await Effect.runPromise(memory.ledger.account('org-1', 'k-1')),
    ).toMatchObject({ creditLimit: 300_000 });
  });

  it('refuses a name the vendor or the sheet already has, and a repeated tax id', async () => {
    const { run } = world([stored('k-1', 'Taller Luna')]);

    const record = await run(
      sheet([
        { rowNumber: 2, name: 'Taller Luna' },
        { rowNumber: 3, name: 'Pinturas Sur' },
        { rowNumber: 4, name: 'PINTURAS SUR' },
        { rowNumber: 5, name: 'Uno', taxIdType: 'nit', taxId: NIT },
        { rowNumber: 6, name: 'Dos', taxIdType: 'nit', taxId: '576937k' },
        {
          rowNumber: 7,
          name: 'Taller Luna',
          taxIdType: 'cui',
          taxId: '1234567890123',
        },
      ]),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'customerImportDuplicate', column: 'name' },
      { rowNumber: 4, code: 'customerImportDuplicate', column: 'name' },
      { rowNumber: 6, code: 'customerImportDuplicate', column: 'taxId' },
      { rowNumber: 7, code: 'customerImportDuplicate', column: 'name' },
    ]);
    expect(record.createdCount).toBe(2);
  });

  it('counts a row another attempt wrote between its claim read and its name check', async () => {
    let reads = 0;
    const { run } = world([stored('k-1', 'Taller Luna')], commands => ({
      ...commands,
      claimed: () => {
        reads += 1;
        return reads === 1
          ? Effect.succeed(undefined)
          : Effect.succeed({
              outcome: 'replayed' as const,
              change: 'create' as const,
              customerId: 'k-1',
            });
      },
    }));

    const record = await run(sheet([{ rowNumber: 2, name: 'Taller Luna' }]));

    expect(record).toMatchObject({ createdCount: 1, rejectedCount: 0 });
  });

  it('refuses an opening, or a limit in another currency, on an existing account', async () => {
    const { run, memory } = world([
      stored('k-1', 'Sol', '576937K'),
      stored('k-2', 'Luna', '1234567890123'),
    ]);
    await Effect.runPromise(
      memory.ledger.setLimit('org-1', 'k-1', 100_000, 'GTQ'),
    );
    await Effect.runPromise(
      memory.ledger.charge(
        'org-1',
        { customerId: 'k-1', orderId: 'o-1', amount: 1_000, currency: 'GTQ' },
        undefined,
      ),
    );
    await Effect.runPromise(
      memory.ledger.setLimit('org-1', 'k-2', 100_000, 'GTQ'),
    );

    const record = await run(
      sheet([
        {
          rowNumber: 2,
          name: 'Sol',
          taxIdType: 'nit',
          taxId: NIT,
          currency: 'GTQ',
          openingBalance: 5_000,
        },
        {
          rowNumber: 3,
          name: 'Luna',
          taxIdType: 'cui',
          taxId: '1234567890123',
          currency: 'USD',
          creditLimit: 5_000,
        },
        {
          rowNumber: 4,
          name: 'Luna',
          taxIdType: 'nit',
          taxId: '12345678',
        },
      ]),
    );

    expect(record.rejections).toEqual([
      {
        rowNumber: 2,
        code: 'customerOpeningAfterMovements',
        column: 'openingBalance',
      },
      { rowNumber: 3, code: 'accountCurrencyMismatch', column: 'currency' },
      { rowNumber: 4, code: 'invalidTaxId', column: 'taxId' },
    ]);
  });

  it.each([
    ['changed', 'staleRevision', 'name'],
    ['currencyMismatch', 'accountCurrencyMismatch', 'currency'],
    ['accountMoved', 'customerOpeningAfterMovements', 'openingBalance'],
  ] as const)(
    'reports a unit that refused as %s',
    async (refusal: CustomerRowRefused, code, column) => {
      const { run } = world([], commands => ({
        ...commands,
        importRow: () => Effect.succeed(refusal),
      }));

      const record = await run(sheet([{ rowNumber: 2, name: 'Taller Luna' }]));

      expect(record.rejections).toEqual([{ rowNumber: 2, code, column }]);
    },
  );

  it('counts a unit that refused because another attempt had just written it', async () => {
    let reads = 0;
    const { run } = world([], commands => ({
      ...commands,
      claimed: () => {
        reads += 1;
        return Effect.succeed(
          reads === 1
            ? undefined
            : {
                outcome: 'replayed' as const,
                change: 'update' as const,
                customerId: 'k-9',
              },
        );
      },
      importRow: () => Effect.succeed('changed' as const),
    }));

    const record = await run(sheet([{ rowNumber: 2, name: 'Taller Luna' }]));

    expect(record).toMatchObject({ updatedCount: 1, rejectedCount: 0 });
  });
});
