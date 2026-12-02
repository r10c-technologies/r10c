import {
  EntityRepositoryFactoryTag,
  ShutdownRegistryTag,
} from '@entifix/business';
import { Unavailable } from '@entifix/core';
import {
  Customer,
  type CustomerLedger,
  CustomerLedgerTag,
  StatementMailerTag,
  VendorNamesTag,
} from '@r10c/business-ts-sales-management';
import {
  makeInMemoryCustomerLedger,
  receivablesDialsLayer,
} from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer, Logger, References } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  startReceivablesSweep,
  sweepReceivablesOnce,
} from './receivables-sweep.js';

interface Logged {
  readonly level: string;
  readonly annotations: Record<string, unknown>;
}

const world = (ledger: CustomerLedger, failMail = false) =>
  Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () =>
        Effect.succeed({
          get: () =>
            Effect.succeed(
              Object.assign(new Customer('Sol'), {
                id: 'k-1',
                email: 'sol@example.com',
                interestRatePerMonth: 100,
              }),
            ),
        }),
    } as never),
    Layer.succeed(CustomerLedgerTag, ledger),
    receivablesDialsLayer(),
    Layer.succeed(VendorNamesTag, { nameOf: () => Effect.succeed('Demo') }),
    Layer.succeed(StatementMailerTag, {
      send: () =>
        failMail
          ? Effect.fail(new Unavailable({ dependency: 'smtp' }))
          : Effect.void,
    }),
  );

const logs = async (
  ledger: CustomerLedger,
  failMail = false,
): Promise<Logged[]> => {
  const logged: Logged[] = [];
  await Effect.runPromise(
    sweepReceivablesOnce.pipe(
      Effect.provide(world(ledger, failMail)),
      Effect.provide(
        Logger.layer([
          Logger.make(({ logLevel, fiber }) => {
            logged.push({
              level: logLevel,
              annotations: {
                ...fiber.getRef(References.CurrentLogAnnotations),
              },
            });
          }),
        ]),
      ),
      Effect.provideService(References.MinimumLogLevel, 'All'),
    ),
  );
  return logged;
};

/** A ledger whose customer owes a charge made long ago. */
const owing = async () => {
  let clock = new Date('2026-01-10T12:00:00Z');
  const ledger = makeInMemoryCustomerLedger(() => clock);
  await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 100_000, 'GTQ'));
  await Effect.runPromise(
    ledger.charge(
      'org-1',
      { customerId: 'k-1', orderId: 'o-1', amount: 10_000, currency: 'GTQ' },
      'c-1',
    ),
  );
  clock = new Date();
  return ledger;
};

describe('one receivables pass', () => {
  it('logs what it posted and reminded', async () => {
    const logged = await logs(await owing());

    expect(logged.map(entry => entry.level)).toEqual(['Debug']);
    expect(logged[0]?.annotations).toMatchObject({
      reviewed: 1,
      reminded: 1,
    });
  });

  it('logs each account it could not review', async () => {
    const logged = await logs(await owing(), true);

    expect(logged[0]).toMatchObject({
      level: 'Error',
      annotations: {
        organizationId: 'org-1',
        customerId: 'k-1',
        code: 'unavailable',
      },
    });
  });

  it('logs nothing for a pass with nothing to do, and a pass that could not run', async () => {
    expect(await logs(makeInMemoryCustomerLedger())).toEqual([]);

    const broken = {
      ...makeInMemoryCustomerLedger(),
      owing: () => Effect.fail(new Unavailable({ dependency: 'mongo' })),
    };
    const logged = await logs(broken);

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      level: 'Error',
      annotations: { code: 'unavailable' },
    });
  });
});

describe('the receivables daemon', () => {
  it('registers itself to stop after the handlers, and stops', async () => {
    const hooks: {
      name: string;
      phase: string;
      run: Effect.Effect<unknown>;
    }[] = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startReceivablesSweep(60_000);
        for (const hook of hooks) yield* hook.run;
      }).pipe(
        Effect.provide(world(makeInMemoryCustomerLedger())),
        Effect.provideService(ShutdownRegistryTag, {
          register: (hook: (typeof hooks)[number]) =>
            Effect.sync(() => {
              hooks.push(hook);
            }),
        } as never),
      ),
    );

    expect(hooks.map(hook => [hook.name, hook.phase])).toEqual([
      ['receivables-sweep', 'flush'],
    ]);
  });
});
