import { ShutdownRegistryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import {
  type FiscalCertifier,
  FiscalCertifierTag,
  type ProductOrderStore,
  ProductOrderStoreTag,
} from '@r10c/business-ts-order-management';
import { Effect, Logger, References } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  startFiscalCertificationSweep,
  sweepFiscalDocuments,
} from './fiscal-certification-sweep.js';

interface Logged {
  readonly level: string;
  readonly annotations: Record<string, unknown>;
}

const logs = async <E>(pass: Effect.Effect<void, E>): Promise<Logged[]> => {
  const logged: Logged[] = [];
  await Effect.runPromise(
    pass.pipe(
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
    ) as Effect.Effect<void>,
  );
  return logged;
};

type Hook = { name: string; phase: string; run: Effect.Effect<unknown> };

const registry = (hooks: Hook[]) =>
  ({
    register: (hook: Hook) =>
      Effect.sync(() => {
        hooks.push(hook);
      }),
  }) as never;

const DOCUMENT = {
  type: 'FACT',
  authorization: 'A',
  series: 'S',
  number: '1',
  certifiedAt: new Date(),
} as const;

/** A store with `certify` and `annul` due, each attempt taken. */
const ordersThat = (
  fiscalDue: ProductOrderStore['fiscalDue'],
): ProductOrderStore =>
  ({
    fiscalDue,
    claimFiscalAttempt: (orderId: string) => Effect.succeed({ id: orderId }),
    recordFiscalDocument: () => Effect.succeed(true),
    recordFiscalVoid: () => Effect.succeed(true),
    recordFiscalFailure: () => Effect.succeed(true),
    get: (orderId: string) =>
      Effect.succeed({ id: orderId, fiscalAuthorization: 'A' }),
    getReturn: (returnId: string) =>
      Effect.succeed({ id: returnId, orderId: 'o-1' }),
    claimReturnFiscalAttempt: (returnId: string) =>
      Effect.succeed({ id: returnId }),
    recordCreditNote: () => Effect.succeed(true),
    recordReturnFiscalFailure: () => Effect.succeed(true),
  }) as unknown as ProductOrderStore;

const certifier = (refuse: boolean): FiscalCertifier => ({
  certify: () =>
    Effect.succeed(
      refuse
        ? { _tag: 'rejected', reason: 'no' }
        : { _tag: 'done', value: DOCUMENT },
    ),
  void: () =>
    Effect.succeed({
      _tag: 'done',
      value: { authorization: 'V', voidedAt: new Date() },
    }),
  creditNote: () =>
    Effect.succeed({ _tag: 'done', value: { ...DOCUMENT, type: 'NCRE' } }),
});

const pass = (orders: ProductOrderStore, refuse = false) =>
  sweepFiscalDocuments(60_000).pipe(
    Effect.provideService(ProductOrderStoreTag, orders),
    Effect.provideService(FiscalCertifierTag, certifier(refuse)),
  );

describe('one fiscal sweep pass', () => {
  it('logs what it certified and voided', async () => {
    const logged = await logs(
      pass(
        ordersThat(() =>
          Effect.succeed({ certify: ['o-1'], void: ['o-2'], credit: ['r-1'] }),
        ),
      ),
    );

    expect(logged).toEqual([
      {
        level: 'Debug',
        annotations: { certified: 1, voided: 1, credited: 1 },
      },
    ]);
  });

  it('warns about a refusal, and leaves the order to the next pass', async () => {
    const logged = await logs(
      pass(
        ordersThat(() =>
          Effect.succeed({ certify: ['o-1'], void: [], credit: [] }),
        ),
        true,
      ),
    );

    expect(logged).toEqual([{ level: 'Warn', annotations: { failed: 1 } }]);
  });

  it('logs nothing for a pass with nothing to do', async () => {
    expect(
      await logs(
        pass(
          ordersThat(() =>
            Effect.succeed({ certify: [], void: [], credit: [] }),
          ),
        ),
      ),
    ).toEqual([]);
  });

  it('logs a pass that could not run, and does not fail', async () => {
    const logged = await logs(
      pass(ordersThat(() => Effect.fail(new Unavailable({})))),
    );

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      level: 'Error',
      annotations: { code: 'unavailable' },
    });
  });
});

describe('the fiscal sweep daemon', () => {
  it('registers itself to stop after the handlers, and stops', async () => {
    const hooks: Hook[] = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startFiscalCertificationSweep(60_000, 60_000);
        for (const hook of hooks) yield* hook.run;
      }).pipe(
        Effect.provideService(
          ProductOrderStoreTag,
          ordersThat(() =>
            Effect.succeed({ certify: [], void: [], credit: [] }),
          ),
        ),
        Effect.provideService(FiscalCertifierTag, certifier(false)),
        Effect.provideService(ShutdownRegistryTag, registry(hooks)),
      ),
    );

    expect(hooks.map(hook => [hook.name, hook.phase])).toEqual([
      ['fiscal-certification-sweep', 'flush'],
    ]);
  });
});
