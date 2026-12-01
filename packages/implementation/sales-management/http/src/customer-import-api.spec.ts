import {
  type EntityApiContext,
  EntityRepositoryFactoryTag,
  IdempotencyKeyTag,
} from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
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

const [importCustomers] = customerImportApi.options.useCases;

const payload = {
  fileName: 'clientes.csv',
  rows: [{ rowNumber: 2, name: 'Taller Luna' }],
};

const run = (key: string | undefined) => {
  const commands = makeInMemoryCustomerImportCommands();
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(makeInMemoryEntityRepository([])),
    }),
    Layer.succeed(CustomerImportCommandsTag, commands),
    Layer.succeed(CustomerLedgerTag, commands.ledger),
    Layer.succeed(CustomerImportLimitTag, { maxRows: 500 }),
  );
  const handled = importCustomers?.handler(
    { payload },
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
});
