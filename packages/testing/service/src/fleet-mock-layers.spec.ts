import { PolicyDecisionTag, ServiceCrossingPolicyTag } from '@entifix/authz';
import {
  ConfigurationRepositoryTag,
  IdempotencyStoreTag,
  TokenServiceTag,
} from '@entifix/business';
import { ServiceCrossingTokenTag } from '@entifix/service-shell';
import { LoadedConfigurationTag } from '@entifix/service-shell/runtime';
import { makeRecordingEventBus } from '@entifix/testing-unit';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import { Effect, Option } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  fleetMockCrossingSecurityLayer,
  fleetMockEventingLayer,
  fleetMockIdempotencyLayer,
  fleetMockSecurityLayer,
} from './fleet-mock-layers.js';

const CONFIGURATION = { service: [{ key: 'token', value: 't' }] };

describe('the fleet mock layers', () => {
  it('binds the security, the real grant table and the configuration', async () => {
    const seen = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TokenServiceTag;
        yield* ServiceCrossingPolicyTag;
        yield* ConfigurationRepositoryTag;
        yield* PolicyDecisionTag;
        return {
          loaded: yield* LoadedConfigurationTag,
          crossing: yield* Effect.serviceOption(ServiceCrossingTokenTag),
        };
      }).pipe(Effect.provide(fleetMockSecurityLayer(CONFIGURATION))),
    );
    expect(seen.loaded).toBe(CONFIGURATION);
    expect(Option.isNone(seen.crossing)).toBe(true);
  });

  it('binds the inbound crossing token when one is named', async () => {
    const token = await Effect.runPromise(
      Effect.service(ServiceCrossingTokenTag).pipe(
        Effect.provide(
          fleetMockCrossingSecurityLayer(CONFIGURATION, 'secret'),
        ),
      ),
    );
    expect(token).toBe('secret');
  });

  it('records what a slice publishes, from the source it names', async () => {
    const bus = makeRecordingEventBus();
    const wired = await Effect.runPromise(
      Effect.gen(function* () {
        return {
          bus: yield* EventBusTag,
          attempts: yield* OutboxMaxAttempts,
          source: yield* EventSourceTag,
        };
      }).pipe(Effect.provide(fleetMockEventingLayer('stock', bus))),
    );
    expect(wired).toEqual({ bus, attempts: 5, source: 'stock' });
    const fresh = await Effect.runPromise(
      Effect.service(EventBusTag).pipe(
        Effect.provide(fleetMockEventingLayer('order')),
      ),
    );
    expect(fresh).not.toBe(bus);
  });

  it('keeps idempotency records in memory', async () => {
    const store = await Effect.runPromise(
      Effect.service(IdempotencyStoreTag).pipe(
        Effect.provide(fleetMockIdempotencyLayer()),
      ),
    );
    expect(store).toBeDefined();
  });
});
