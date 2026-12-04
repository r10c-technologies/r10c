import {
  type EntityApiContext,
  EntityRepositoryFactoryTag,
  IdempotencyKeyTag,
} from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { PublishedPriceReaderTag } from '@r10c/business-ts-catalog-contracts';
import { makeScriptedPublishedPriceReader } from '@r10c/business-ts-catalog-contracts/testing';
import {
  CustomerImportCommandsTag,
  CustomerImportLimitTag,
  CustomerLedgerTag,
} from '@r10c/business-ts-sales-management';
import { makeInMemoryCustomerImportCommands } from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { customerImportApi } from './sales-api.js';

const context: EntityApiContext = {
  organizationId: 'org-1',
  links: {
    record: id => [{ rel: 'self', href: `/x/${String(id)}` }],
    collection: () => [],
  },
};

const [importCustomers, importPrices] = customerImportApi.options.useCases;

const payload = {
  fileName: 'clientes.csv',
  rows: [{ rowNumber: 2, name: 'Taller Luna' }],
};

const run = (
  key: string | undefined,
  route: typeof importCustomers | typeof importPrices = importCustomers,
  body: unknown = payload,
) => {
  const commands = makeInMemoryCustomerImportCommands();
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(makeInMemoryEntityRepository([])),
    }),
    Layer.succeed(CustomerImportCommandsTag, commands),
    Layer.succeed(CustomerLedgerTag, commands.ledger),
    Layer.succeed(CustomerImportLimitTag, { maxRows: 500 }),
    Layer.succeed(
      PublishedPriceReaderTag,
      makeScriptedPublishedPriceReader(() => ({ status: 404 })),
    ),
  );
  const handled = (route as typeof importCustomers)?.handler(
    { payload: body },
    context,
  ) as Effect.Effect<unknown, unknown, never>;
  return Effect.runPromise(
    (key === undefined
      ? handled
      : Effect.provideService(handled, IdempotencyKeyTag, key)
    ).pipe(Effect.provide(layer as never)),
  ) as Promise<{ readonly data: Record<string, unknown> }>;
};

describe('the customer import route', () => {
  it('serves reads and the one verb, never a save', () => {
    expect(customerImportApi.options.verbs).toEqual(['list', 'get']);
    expect(importCustomers?.idempotent).toBe('unit');
    expect(importPrices?.idempotent).toBe('unit');
  });

  it('answers the import record, under the request key', async () => {
    const answered = await run('key-1');

    expect(answered.data).toMatchObject({
      id: 'key-1',
      fileName: 'clientes.csv',
      status: 'completed',
      createdCount: 1,
    });
  });

  it('mints an id for a request that sent no key', async () => {
    const answered = await run(undefined);

    expect(typeof answered.data['id']).toBe('string');
  });

  it('answers a price sheet’s record, refusing a product nobody publishes', async () => {
    const answered = await run('key-2', importPrices, {
      fileName: 'precios.csv',
      locale: 'es',
      rows: [{ rowNumber: 2, taxId: '576937K', sku: 'TOR-14', price: '1' }],
    });

    expect(answered.data).toMatchObject({
      id: 'key-2',
      sheet: 'prices',
      status: 'partial',
      rejectedCount: 1,
    });
  });

  it('mints an id for a price sheet that sent no key', async () => {
    const answered = await run(undefined, importPrices, {
      fileName: 'precios.csv',
      locale: 'en',
      rows: [],
    });

    expect(typeof answered.data['id']).toBe('string');
  });
});
