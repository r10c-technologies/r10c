import { PolicyDecisionTag, ServiceCrossingPolicyTag } from '@entifix/authz';
import { IdempotencyStoreTag, TokenServiceTag } from '@entifix/business';
import type { ConfigurationPlain } from '@entifix/core';
import { makeJoseTokenService } from '@entifix/jwt';
import { ServiceCrossingTokenTag } from '@entifix/service-shell';
import { LoadedConfigurationTag } from '@entifix/service-shell/runtime';
import {
  E2E_KEY_ID,
  E2E_PUBLIC_KEY_PEM,
  fakeConfigurationLayer,
} from '@entifix/testing-e2e/fixtures';
import {
  makeInMemoryIdempotencyStore,
  makeRecordingEventBus,
} from '@entifix/testing-unit';
import {
  type EventBus,
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import {
  AUTH_TOKEN_AUDIENCE,
  AUTH_TOKEN_ISSUER,
} from '@r10c/business-ts-authn';
import {
  makeFleetPolicyDecision,
  r10cServiceCrossingPolicy,
} from '@r10c/business-ts-authz-grants';
import { Layer } from 'effect';

/**
 * The configuration a service would fetch from config-service at boot, under
 * both tags a composition reads it through: the repository its rows are read
 * from, and the loaded document `GET /api/config` reports.
 */
export const fleetMockConfigurationLayer = (
  configuration: ConfigurationPlain,
) =>
  Layer.mergeAll(
    fakeConfigurationLayer(configuration),
    Layer.succeed(LoadedConfigurationTag, configuration),
  );

/**
 * The fleet's security, as `fleetSecurityLayer` binds it: a token service that
 * verifies the e2e key, the real grant table and crossing policy, and the
 * configuration. Shop roles' grants are not resolved: a mock profile has no
 * auth-service to ask, so a principal holds its rung's grants alone.
 */
export const fleetMockSecurityLayer = (configuration: ConfigurationPlain) =>
  Layer.mergeAll(
    Layer.succeed(
      TokenServiceTag,
      makeJoseTokenService({
        publicKeyPem: E2E_PUBLIC_KEY_PEM,
        keyId: E2E_KEY_ID,
        issuer: AUTH_TOKEN_ISSUER,
        audience: AUTH_TOKEN_AUDIENCE,
      }),
    ),
    Layer.succeed(PolicyDecisionTag, makeFleetPolicyDecision()),
    Layer.succeed(ServiceCrossingPolicyTag, r10cServiceCrossingPolicy),
    fleetMockConfigurationLayer(configuration),
  );

/**
 * …and the crossing token the service accepts inbound (ADR 0023), for a
 * service that serves a crossing route. The matching `service.token` row in
 * the configuration is what `GET /api/config` reports.
 */
export const fleetMockCrossingSecurityLayer = (
  configuration: ConfigurationPlain,
  crossingToken: string,
) =>
  Layer.mergeAll(
    fleetMockSecurityLayer(configuration),
    Layer.succeed(ServiceCrossingTokenTag, crossingToken),
  );

/**
 * What a slice publishes through, recorded rather than sent: under `mock`
 * nothing consumes it. Pass `bus` to read what was published.
 */
export const fleetMockEventingLayer = (
  source: string,
  bus: EventBus = makeRecordingEventBus(),
) =>
  Layer.mergeAll(
    Layer.succeed(EventBusTag, bus),
    Layer.succeed(OutboxMaxAttempts, 5),
    Layer.succeed(EventSourceTag, source),
  );

/** `Idempotency-Key` records, in memory (ADR 0068). */
export const fleetMockIdempotencyLayer = () =>
  Layer.succeed(
    IdempotencyStoreTag,
    makeInMemoryIdempotencyStore({ retentionMs: 60_000 }),
  );
