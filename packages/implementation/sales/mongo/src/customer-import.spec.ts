import {
  TenantDatabaseResolverTag,
  TenantDirectoryTag,
} from '@entifix/business';
import { deserializeSingleEntity, serializeEntity } from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import { COMMAND_INBOX_COLLECTION } from '@entifix/mongo/transactions';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  Customer,
  CustomerImport,
  type CustomerImportCommands,
  CustomerImportCommandsTag,
  type CustomerLedger,
  CustomerLedgerTag,
} from '@r10c/business-ts-sales-management';
import { describeCustomerImportCommandsContract } from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  CUSTOMER_COLLECTION,
  MongoCustomerImportCommandsLayer,
} from './customer-import.js';
import { MongoCustomerLedgerLayer } from './customer-ledger.js';

type Fake = ReturnType<typeof makeFakeMongoDb>;

const ORGANIZATIONS = ['org-a', 'org-b'] as const;

/** One fake database per organization, and both cells over them. */
const world = async () => {
  const fakes = Object.fromEntries(
    ORGANIZATIONS.map(org => [org, makeFakeMongoDb()]),
  ) as Record<string, Fake>;
  const dbs = Object.fromEntries(
    Object.entries(fakes).map(([org, fake]) => [
      org,
      Object.assign(fake.db as object, { databaseName: `sales_${org}` }) as Db,
    ]),
  );
  const base = Layer.mergeAll(
    Layer.succeed(MongoClientTag, fakes['org-a'] as never),
    Layer.succeed(TenantDatabaseResolverTag, {
      forOrganization: (organizationId: string) =>
        Effect.succeed(dbs[organizationId] as Db),
    }),
    Layer.succeed(TenantDirectoryTag, { list: () => Effect.succeed([]) }),
  );
  const layer = Layer.mergeAll(
    MongoCustomerImportCommandsLayer,
    MongoCustomerLedgerLayer,
  ).pipe(Layer.provide(base));
  const [commands, ledger] = await Effect.runPromise(
    Effect.all([CustomerImportCommandsTag, CustomerLedgerTag]).pipe(
      Effect.provide(layer),
    ),
  );
  const collection = (org: string, name: string) =>
    (dbs[org] as Db).collection(name);
  return {
    fakes,
    commands: commands as CustomerImportCommands,
    ledger: ledger as CustomerLedger,
    collection,
    customer: async (org: string, id: string) => {
      const found = await collection(org, CUSTOMER_COLLECTION).findOne(
        { id },
        { projection: { _id: 0 } },
      );
      return found === null
        ? undefined
        : ((await Effect.runPromise(
            deserializeSingleEntity(Customer, found),
          )) as Customer);
    },
    seed: async (org: string, customer: Customer) => {
      await collection(org, CUSTOMER_COLLECTION).insertOne({
        ...serializeEntity(Customer, customer),
        id: customer.id,
      });
    },
  };
};

describeCustomerImportCommandsContract('the Mongo import commands', world);

describe('the Mongo import commands beyond the contract', () => {
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

  it('reports a claim whose stored answer will not read back as a store failure', async () => {
    const subject = await world();
    await subject
      .collection('org-a', COMMAND_INBOX_COLLECTION)
      .insertOne({ commandId: 'k:2', replay: { change: 'other' } });

    const failure = await run(
      Effect.flip(subject.commands.claimed('org-a', 'k:2')),
    );
    const replayedBadly = await run(
      Effect.flip(
        subject.commands.importRow('org-a', 'k:2', {
          customer: Object.assign(new Customer('Sol'), { id: 'c-1' }),
          change: 'create',
        }),
      ),
    );

    expect(failure).toMatchObject({ _tag: 'Unavailable' });
    expect(replayedBadly).toMatchObject({ _tag: 'Unavailable' });
  });

  it('keeps a customer’s stored contact when the row leaves it empty', async () => {
    const subject = await world();
    const stored = Object.assign(new Customer('Sol'), {
      id: 'c-1',
      revision: 3,
      phone: '5555',
      email: 'sol@example.com',
      taxIdType: 'cf',
    });
    await subject.seed('org-a', stored);
    const read = (await subject.customer('org-a', 'c-1')) as Customer;
    read.phone = undefined;
    read.email = undefined;
    read.name = 'Sol S.A.';

    await run(
      subject.commands.importRow('org-a', 'k:3', {
        customer: read,
        change: 'update',
      }),
    );

    expect(await subject.customer('org-a', 'c-1')).toMatchObject({
      name: 'Sol S.A.',
      phone: '5555',
      email: 'sol@example.com',
      revision: 4,
    });
  });

  it('answers a second record under one id with the first', async () => {
    const subject = await world();
    const first = Object.assign(new CustomerImport('a.csv'), {
      id: 'i-1',
      rejections: [{ rowNumber: 2, code: 'invalidTaxId', column: 'taxId' }],
    });

    await run(subject.commands.record('org-a', first));
    const again = await run(
      subject.commands.record(
        'org-a',
        Object.assign(new CustomerImport('b.csv'), { id: 'i-1' }),
      ),
    );

    expect(again).toMatchObject({ fileName: 'a.csv' });
    expect(again.rejections).toHaveLength(1);
  });
});
