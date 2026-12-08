import { PolicyDecisionTag, ServiceCrossingPolicyTag } from '@entifix/authz';
import { ConfigurationRepositoryTag, TokenServiceTag } from '@entifix/business';
import type { UpstreamUnavailable } from '@entifix/core';
import { makeJoseTokenService } from '@entifix/jwt';
import {
  ServiceCrossingCallersTag,
  ServiceCrossingTokenTag,
} from '@entifix/service-shell';
import { LoadedConfigurationTag } from '@entifix/service-shell/runtime';
import {
  AUTH_TOKEN_AUDIENCE,
  AUTH_TOKEN_ISSUER,
} from '@r10c/business-ts-authn';
import {
  makeFleetPolicyDecision,
  r10cServiceCrossingPolicy,
} from '@r10c/business-ts-authz-grants';
import { Duration, Effect, Layer } from 'effect';

import type { FleetConfiguration } from './fleet-service.js';
import {
  httpMemberGrantsLookup,
  memberGrantsLayer,
  type MemberGrantsLookup,
} from './member-grants.js';

/**
 * What every service that verifies a session provides, from its own
 * configuration:
 *
 * - the access-token **verifier** — the public half of `jwt` only, so a
 *   service that verifies tokens holds no material that can sign one;
 * - r10c's grant table and crossing policy, so a grant comes from
 *   `ROLE_PERMISSIONS` and never from the token;
 * - the configuration itself, for `GET /api/config`.
 *
 * auth-service is the one service that signs, and composes its own token
 * service instead of this one.
 */
export const fleetSecurityLayer = ({ plain, store }: FleetConfiguration) =>
  Effect.gen(function* () {
    const publicKeyPem = yield* store.in('jwt').getString('publicKey');
    const keyId = yield* store.in('jwt').getString('keyId');

    return Layer.mergeAll(
      Layer.succeed(
        TokenServiceTag,
        makeJoseTokenService({
          publicKeyPem,
          keyId,
          issuer: AUTH_TOKEN_ISSUER,
          audience: AUTH_TOKEN_AUDIENCE,
        }),
      ),
      fleetPolicyLayer({ plain, store }),
    );
  });

/**
 * The grant table, the crossing policy and the loaded configuration, with no
 * resolver of shop roles — for auth-service, which holds the roles and binds a
 * resolver reading its own store (ADR 0098).
 */
export const fleetPolicyBaseLayer = ({ plain, store }: FleetConfiguration) =>
  Layer.mergeAll(
    Layer.succeed(ConfigurationRepositoryTag, store),
    Layer.succeed(LoadedConfigurationTag, plain),
    Layer.succeed(PolicyDecisionTag, makeFleetPolicyDecision()),
    Layer.succeed(ServiceCrossingPolicyTag, r10cServiceCrossingPolicy),
  );

/**
 * Each member's shop roles, resolved by `lookup` and trusted for
 * `authz.memberGrantsTtlMs` — the revocation bound (ADR 0098). With no
 * `lookup`, from auth-service over HTTP at `authz.memberGrantsUrl` within
 * `authz.memberGrantsTimeoutMs`; auth-service passes its own store's.
 */
export const fleetMemberGrantsLayer = <E = never, R = never>(
  { store }: FleetConfiguration,
  lookup?: MemberGrantsLookup<E, R>,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const authz = store.in('authz');
      const ttl = Duration.millis(yield* authz.getNumber('memberGrantsTtlMs'));
      return memberGrantsLayer<E | UpstreamUnavailable, R>(
        lookup ??
          httpMemberGrantsLookup(
            yield* authz.getString('memberGrantsUrl'),
            yield* authz.getNumber('memberGrantsTimeoutMs'),
          ),
        ttl,
      );
    }),
  );

/**
 * The policy layer every service but auth-service binds: the base, and each
 * member's shop roles resolved from auth-service (ADR 0098).
 */
export const fleetPolicyLayer = (configuration: FleetConfiguration) =>
  Layer.merge(
    fleetPolicyBaseLayer(configuration),
    fleetMemberGrantsLayer(configuration),
  );

/**
 * The crossing token this service **accepts**, from its own `service.token`
 * row.
 *
 * ⚠️ Each participant's token is its own `is_secret` row with its own
 * rotation, never the fleet's `CONFIG_SERVICE_TOKEN`: one leaked secret must
 * not reach two stores (ADR 0023).
 */
export const crossingTokenLayer = ({ store }: FleetConfiguration) =>
  Effect.map(store.in('service').getString('token'), token =>
    Layer.succeed(ServiceCrossingTokenTag, token),
  );

/**
 * The crossing tokens of **named callers** this service accepts, each from its
 * own `service.<caller>Token` row: a route whose guard names a caller opens to
 * that caller's token alone, never to `service.token` (ADR 0076 §6).
 *
 * ⚠️ Read at boot, so a declared caller with no row stops the process rather
 * than failing every request to its route.
 */
export const crossingCallersLayer = (
  { store }: FleetConfiguration,
  callers: readonly string[],
) =>
  Effect.map(
    Effect.forEach(callers, caller =>
      Effect.map(
        store.in('service').getString(`${caller}Token`),
        token => [caller, token] as const,
      ),
    ),
    entries => Layer.succeed(ServiceCrossingCallersTag, new Map(entries)),
  );
