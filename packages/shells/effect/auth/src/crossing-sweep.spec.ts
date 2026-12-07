import { ShutdownRegistryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { CrossingStoreTag } from '@r10c/business-ts-authn';
import {
  crossingOpening,
  makeInMemoryCrossingStore,
} from '@r10c/business-ts-authn/testing';
import { Effect, Logger, References } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  CrossingSweepIntervalMs,
  crossingSweepPass,
  startCrossingSweep,
} from './crossing-sweep.js';

const SHOPS = {
  shops: [{ id: 'org-open', status: 'active', domains: ['catalog'] }],
};

const logsOf = async (store: CrossingStoreTag['Service']) => {
  const logged: Array<{ level: string; annotations: object }> = [];
  await Effect.runPromise(
    crossingSweepPass.pipe(
      Effect.provideService(CrossingStoreTag, store),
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

describe('crossingSweepPass, at its fork site', () => {
  it('closes what is past its end, logging how many, and nothing when quiet', async () => {
    const { store, crossings } = makeInMemoryCrossingStore(SHOPS);
    // `crossingOpening` ends half an hour after a fixed instant long gone.
    await Effect.runPromise(store.record(crossingOpening('c-1')));

    expect(await logsOf(store)).toEqual([
      { level: 'Info', annotations: { closed: 1 } },
    ]);
    expect(crossings.get('c-1')?.endedBy).toBe('expiry');
    expect(await logsOf(store)).toEqual([]);
  });

  it('logs a failing store, and lets the next pass try again', async () => {
    const logged = await logsOf({
      expireDue: () => Effect.fail(new Unavailable({ dependency: 'mongo' })),
    } as unknown as CrossingStoreTag['Service']);

    expect(logged).toEqual([
      expect.objectContaining({
        level: 'Error',
        annotations: expect.objectContaining({ code: 'unavailable' }),
      }),
    ]);
  });
});

describe('the crossing sweep daemon', () => {
  it('passes once at boot, registers to stop before intake ends, and stops', async () => {
    const { store } = makeInMemoryCrossingStore(SHOPS);
    const hooks: Array<{
      name: string;
      phase: string;
      run: Effect.Effect<unknown>;
    }> = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startCrossingSweep;
        for (const hook of hooks) yield* hook.run;
      }).pipe(
        Effect.provideService(CrossingStoreTag, store),
        Effect.provideService(CrossingSweepIntervalMs, 60_000),
        Effect.provideService(ShutdownRegistryTag, {
          register: (hook: (typeof hooks)[number]) =>
            Effect.sync(() => {
              hooks.push(hook);
            }),
        } as never),
      ) as Effect.Effect<void>,
    );

    expect(hooks.map(hook => [hook.name, hook.phase])).toEqual([
      ['crossing-sweep', 'stop-intake'],
    ]);
  });
});
