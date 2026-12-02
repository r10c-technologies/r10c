import {
  TenantDatabaseResolverTag,
  TenantDirectoryTag,
} from '@entifix/business';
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

import {
  CUSTOMER_ACCOUNT_COLLECTION,
  MongoCustomerLedgerLayer,
} from './customer-ledger.js';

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
        Layer.succeed(TenantDirectoryTag, {
          list: () =>
            Effect.succeed(
              Object.entries(dbs).map(([organizationId, handle]) => ({
                organizationId,
                handle,
              })),
            ),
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

  it('answers a return already credited by another command, and a lost one as a store failure', async () => {
    const credit = {
      customerId: 'k',
      orderId: 'o',
      returnId: 'ret-1',
      amount: 5,
      currency: 'GTQ',
    };
    const written = makeFakeMongoDb();
    const ledger = await world({ org: written });
    await run(ledger.credit('org', credit, 'r-1'));
    written.failOn(
      'insertOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );
    // An account already open, so the only insert is the movement's.
    const lost = makeFakeMongoDb({
      [CUSTOMER_ACCOUNT_COLLECTION]: [
        { id: 'k', balance: 0, creditLimit: 0, currency: 'GTQ', version: 0 },
      ],
    });
    lost.failOn(
      'insertOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );

    expect(await run(ledger.credit('org', credit, undefined))).toMatchObject({
      _tag: 'replayed',
      movement: { kind: 'return-credit', reference: 'ret-1' },
    });
    expect(
      isStoreFault(
        await run(
          Effect.flip(
            (await world({ org: lost })).credit('org', credit, undefined),
          ),
        ),
      ),
    ).toBe(true);
  });

  it('takes an account another write opened first, and reports any other failure to open one', async () => {
    const pay = { customerId: 'k', amount: 5, currency: 'GTQ' };
    const raced = makeFakeMongoDb({
      [CUSTOMER_ACCOUNT_COLLECTION]: [
        { id: 'k', balance: 0, creditLimit: 0, currency: 'GTQ', version: 0 },
      ],
    });
    raced.failOnce(
      'updateOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );
    const down = makeFakeMongoDb();
    down.failOnce('updateOne', new Error('network down'));

    expect(
      await run((await world({ org: raced })).pay('org', pay, undefined)),
    ).toMatchObject({ _tag: 'recorded' });
    expect(
      isStoreFault(
        await run(
          Effect.flip((await world({ org: down })).pay('org', pay, undefined)),
        ),
      ),
    ).toBe(true);
  });

  it('refuses a payment, a credit and a credit refund in another currency', async () => {
    const ledger = await world({ org: makeFakeMongoDb() });
    await run(ledger.setLimit('org', 'k', 1_000, 'GTQ'));
    const flipped = <A, E>(effect: Effect.Effect<A, E>) =>
      run(Effect.flip(effect));

    expect(
      await flipped(
        ledger.pay(
          'org',
          { customerId: 'k', amount: 1, currency: 'USD' },
          undefined,
        ),
      ),
    ).toMatchObject({ code: 'accountCurrencyMismatch', account: 'GTQ' });
    expect(
      await flipped(
        ledger.credit(
          'org',
          {
            customerId: 'k',
            orderId: 'o',
            returnId: 'r',
            amount: 1,
            currency: 'USD',
          },
          undefined,
        ),
      ),
    ).toMatchObject({ code: 'accountCurrencyMismatch' });
    expect(
      await flipped(
        ledger.refundCredit(
          'org',
          { customerId: 'k', amount: 1, currency: 'USD' },
          undefined,
        ),
      ),
    ).toMatchObject({ code: 'accountCurrencyMismatch' });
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
