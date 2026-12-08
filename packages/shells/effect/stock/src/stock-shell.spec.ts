import { generateKeyPairSync } from 'node:crypto';

import { ShutdownRegistryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import {
  type ExpirySweep,
  type Reconciliation,
  type StockLedger,
  StockLedgerTag,
} from '@r10c/business-ts-stock-management';
import {
  configurationRows,
  fleetConfigurationOf,
} from '@r10c/shells-effect-service';
import { Effect, Layer, Logger, Metric, Ref, References } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  makeAppLayer,
  reconcileStock,
  startReconciliationSweep,
  startReservationSweep,
  stockComposition,
  stockCounterDrift,
  sweepExpiredHolds,
} from './index.js';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const CONFIGURATION = fleetConfigurationOf({
  jwt: configurationRows({
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    keyId: 'spec-key',
  }),
  service: configurationRows({ token: 'spec-crossing-token' }),
  mongo: configurationRows({
    uri: 'mongodb://127.0.0.1:1/?directConnection=true',
  }),
  tenant: configurationRows({
    dbPrefix: 'stock_',
  }),
  reservation: configurationRows({ ttlSeconds: 900, maxHoldSeconds: 259_200 }),
  stock: configurationRows({
    reconcileIntervalMs: 600_000,
    reservationSweepMs: 30_000,
  }),
  rabbitmq: configurationRows({ uri: 'amqp://127.0.0.1:1' }),
  amqp: configurationRows({ uri: 'amqp://127.0.0.1:1' }),
  outbox: configurationRows({ maxAttempts: 4 }),
  idempotency: configurationRows({ retentionMs: 60_000 }),
});

const seed = () => Effect.void;

describe('the stock shell', () => {
  it('composes from its configuration without dialling anything', async () => {
    const layer = await Effect.runPromise(
      stockComposition({ seed })(CONFIGURATION),
    );

    expect(Layer.isLayer(layer)).toBe(true);
  });

  it('refuses a configuration with no hold lifetime, at boot', async () => {
    const exit = await Effect.runPromiseExit(
      stockComposition({ seed })(
        fleetConfigurationOf({ ...CONFIGURATION.plain, reservation: [] }),
      ),
    );

    expect(exit._tag).toBe('Failure');
  });

  it('offers the booted composition as a layer', () => {
    expect(Layer.isLayer(makeAppLayer({ seed }))).toBe(true);
  });
});

interface Logged {
  readonly level: string;
  readonly message: unknown;
  readonly annotations: Record<string, unknown>;
}

const ledgerThat = (
  releaseExpired: StockLedger['releaseExpired'],
): StockLedger => ({ releaseExpired }) as unknown as StockLedger;

const sweepWith = async (ledger: StockLedger): Promise<Logged[]> => {
  const logged: Logged[] = [];
  await Effect.runPromise(
    sweepExpiredHolds.pipe(
      Effect.provideService(StockLedgerTag, ledger),
      Effect.provide(
        Logger.layer([
          Logger.make(({ logLevel, message, fiber }) => {
            logged.push({
              level: logLevel,
              message,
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

describe('one reaper pass', () => {
  it('logs each hold it could not release by code, and what it released', async () => {
    const sweep: ExpirySweep = {
      released: 2,
      failed: [
        {
          database: 'stock_a',
          reservationId: 'r-1',
          failure: new Unavailable({ dependency: 'mongo' }),
        },
      ],
    };

    const logged = await sweepWith(ledgerThat(() => Effect.succeed(sweep)));

    expect(logged.map(entry => entry.level)).toEqual(['Error', 'Debug']);
    expect(logged[0]?.annotations).toEqual({
      database: 'stock_a',
      reservationId: 'r-1',
      code: 'unavailable',
      category: 'unavailable',
    });
    expect(logged[1]?.annotations).toEqual({ released: 2 });
  });

  it('logs nothing for a pass with nothing to do', async () => {
    expect(
      await sweepWith(
        ledgerThat(() => Effect.succeed({ released: 0, failed: [] })),
      ),
    ).toEqual([]);
  });

  it('logs a pass that could not run, and does not fail', async () => {
    const logged = await sweepWith(
      ledgerThat(() => Effect.fail(new Unavailable({}))),
    );

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      level: 'Error',
      annotations: { code: 'unavailable' },
    });
  });
});

describe('the reaper daemon', () => {
  it('registers itself to stop after the handlers, and stops', async () => {
    const hooks: Array<{
      name: string;
      phase: string;
      run: Effect.Effect<unknown>;
    }> = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startReservationSweep(30_000);
        for (const hook of hooks) yield* hook.run;
      }).pipe(
        Effect.provideService(
          StockLedgerTag,
          ledgerThat(() => Effect.succeed({ released: 0, failed: [] })),
        ),
        Effect.provideService(ShutdownRegistryTag, {
          register: (hook: (typeof hooks)[number]) =>
            Effect.sync(() => {
              hooks.push(hook);
            }),
        } as never),
      ),
    );

    expect(hooks.map(hook => [hook.name, hook.phase])).toEqual([
      ['reservation-sweep', 'flush'],
    ]);
  });
});

const logsOf = (logged: Logged[]) =>
  Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      logged.push({
        level: logLevel,
        message,
        annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
      });
    }),
  ]);

describe('reconciling the counters', () => {
  const drift = {
    organizationId: 'org-a',
    offeringId: 'o-1',
    expected: { onHand: 9, reserved: 1 },
    actual: { onHand: 8, reserved: 1 },
  };
  const passes = async (
    answers: ReadonlyArray<Effect.Effect<Reconciliation, Unavailable>>,
  ) => {
    const logged: Logged[] = [];
    let call = 0;
    const ledger = {
      reconcile: () => answers[call++] as Effect.Effect<Reconciliation>,
    } as unknown as StockLedger;
    const gauge = await Effect.runPromise(
      Effect.gen(function* () {
        const seen = yield* Ref.make<ReadonlySet<string>>(new Set());
        for (const _ of answers) yield* reconcileStock(seen);
        return (yield* Metric.value(stockCounterDrift)).value;
      }).pipe(
        Effect.provideService(StockLedgerTag, ledger),
        Effect.provide(logsOf(logged)),
        Effect.provideService(References.MinimumLogLevel, 'All'),
      ),
    );
    return { logged, gauge };
  };

  it('logs a drift only once a second pass finds it unchanged, and gauges it', async () => {
    const { logged, gauge } = await passes([
      Effect.succeed({ drifts: [drift] }),
      Effect.succeed({ drifts: [drift] }),
    ]);

    expect(logged.map(entry => entry.level)).toEqual(['Warn']);
    expect(logged[0]?.annotations).toEqual({
      organizationId: 'org-a',
      offeringId: 'o-1',
      expectedOnHand: 9,
      expectedReserved: 1,
      actualOnHand: 8,
      actualReserved: 1,
    });
    expect(gauge).toBe(1);
  });

  it('lets a drift that was gone on the next pass go, and gauges zero', async () => {
    const { logged, gauge } = await passes([
      Effect.succeed({ drifts: [drift] }),
      Effect.succeed({ drifts: [] }),
    ]);

    expect(logged).toEqual([]);
    expect(gauge).toBe(0);
  });

  it('logs a pass that could not run, and does not fail', async () => {
    const { logged } = await passes([
      Effect.fail(new Unavailable({ dependency: 'mongo' })),
    ]);

    expect(logged).toMatchObject([
      { level: 'Error', annotations: { code: 'unavailable' } },
    ]);
  });

  it('runs as a daemon that stops after the handlers', async () => {
    const hooks: Array<{
      name: string;
      phase: string;
      run: Effect.Effect<unknown>;
    }> = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startReconciliationSweep(600_000);
        for (const hook of hooks) yield* hook.run;
      }).pipe(
        Effect.provideService(StockLedgerTag, {} as StockLedger),
        Effect.provideService(ShutdownRegistryTag, {
          register: (hook: (typeof hooks)[number]) =>
            Effect.sync(() => {
              hooks.push(hook);
            }),
        } as never),
      ),
    );

    expect(hooks.map(hook => [hook.name, hook.phase])).toEqual([
      ['stock-reconciliation', 'flush'],
    ]);
  });
});
