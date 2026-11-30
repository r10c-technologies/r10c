import { TenantDatabaseResolverTag } from '@entifix/business';
import { isStoreFault } from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import { COMMAND_INBOX_COLLECTION } from '@entifix/mongo/transactions';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  type CustomerLedger,
  CustomerLedgerTag,
} from '@r10c/business-ts-sales-management';
import {
  CUSTOMER_CONTRACT_ORGANIZATIONS,
  describeCustomerLedgerContract,
} from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import { MongoCustomerLedgerLayer } from './customer-ledger.js';

type Fake = ReturnType<typeof makeFakeMongoDb>;

const named = (fake: Fake, name: string) =>
  Object.assign(fake.db as object, { databaseName: name }) as Db;

const world = (stores: Record<string, Fake>) => {
  const [client] = Object.values(stores) as [Fake];
  const dbs = Object.fromEntries(
    Object.entries(stores).map(([org, fake]) => [
      org,
      named(fake, `sales_${org}`),
    ]),
  );
  const layer = MongoCustomerLedgerLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MongoClientTag, client as never),
        Layer.succeed(TenantDatabaseResolverTag, {
          forOrganization: (organizationId: string) =>
            Effect.succeed(dbs[organizationId] as Db),
        }),
      ),
    ),
  );
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* CustomerLedgerTag;
    }).pipe(Effect.provide(layer)),
  ) as Promise<CustomerLedger>;
};

describeCustomerLedgerContract('the Mongo ledger', () =>
  world(
    Object.fromEntries(
      CUSTOMER_CONTRACT_ORGANIZATIONS.map(org => [org, makeFakeMongoDb()]),
    ),
  ),
);

describe('the Mongo ledger beyond the contract', () => {
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

  it('reports a movement the driver failed, or wrote twice, as a store failure', async () => {
    const charge = async (fake: Fake) => {
      const ledger = await world({ org: fake });
      await run(ledger.setLimit('org', 'k', 1_000, 'GTQ'));
      return run(
        Effect.flip(
          ledger.charge(
            'org',
            { customerId: 'k', orderId: 'o', amount: 1, currency: 'GTQ' },
            undefined,
          ),
        ),
      );
    };
    const twice = makeFakeMongoDb();
    twice.failOn(
      'insertOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );
    const down = makeFakeMongoDb();
    down.failOn('insertOne', new Error('network down'));

    expect(isStoreFault(await charge(twice))).toBe(true);
    expect(isStoreFault(await charge(down))).toBe(true);
  });

  it('refuses a claimed command that remembers no movement', async () => {
    const ledger = await world({
      org: makeFakeMongoDb({
        [COMMAND_INBOX_COLLECTION]: [
          { commandId: 'c-empty', claimedAt: 'then' },
        ],
      }),
    });
    await run(ledger.setLimit('org', 'k', 1_000, 'GTQ'));

    expect(
      isStoreFault(
        await run(
          Effect.flip(
            ledger.charge(
              'org',
              { customerId: 'k', orderId: 'o', amount: 1, currency: 'GTQ' },
              'c-empty',
            ),
          ),
        ),
      ),
    ).toBe(true);
  });

  it('refuses a charge to an account kept in another currency', async () => {
    const ledger = await world({ org: makeFakeMongoDb() });
    await run(ledger.setLimit('org', 'k', 1_000, 'GTQ'));

    expect(
      await run(
        Effect.flip(
          ledger.charge(
            'org',
            { customerId: 'k', orderId: 'o', amount: 1, currency: 'USD' },
            undefined,
          ),
        ),
      ),
    ).toMatchObject({ code: 'accountCurrencyMismatch' });
  });
});
