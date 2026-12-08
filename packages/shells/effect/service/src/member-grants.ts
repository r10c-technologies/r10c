import type { Permission } from '@entifix/authz';
import type { RequestPrincipal } from '@entifix/business';
import { UpstreamUnavailable } from '@entifix/core';
import { PrincipalGrantsTag } from '@entifix/service-shell';
import { mayHoldShopRoles } from '@r10c/business-ts-authz-grants';
import { fleetToken } from '@r10c/utils-ts-fleet';
import { Cache, Duration, Effect, Exit, Layer } from 'effect';

/** How a shop's roles reach a service: a member's grants, by shop and party. */
export type MemberGrantsLookup<E, R> = (
  organizationId: string,
  partyId: string,
) => Effect.Effect<readonly Permission[], E, R>;

/** The cache key of a member whose shop could have given them roles. */
const keyOf = (principal: RequestPrincipal): string | undefined =>
  principal.partyId === undefined || !mayHoldShopRoles(principal)
    ? undefined
    : `${principal.organizationId}\u0000${principal.partyId}`;

/**
 * Resolve each verified caller's shop roles once per `ttl` (ADR 0098), for
 * every decision the service takes on it — guard, `$metadata`, a verb's link
 * (entifix ADR 0040).
 *
 * ⚠️ **Fail closed, and never remember the failure.** A lookup that fails
 * grants nothing for that request, and its entry is dropped at once rather
 * than kept for the whole `ttl`: an auth-service restart must cost the
 * requests made while it is down, not thirty seconds after it is back. This is
 * a slice shell, where logging belongs (ADR 0064): the refusal that follows
 * carries no reason, so the warning is the only place the cause is said.
 *
 * The `ttl` is the revocation bound: taking a role from someone reaches this
 * service when its entry expires.
 */
export const memberGrantsLayer = <E, R>(
  lookup: MemberGrantsLookup<E, R>,
  ttl: Duration.Input,
) =>
  Layer.effect(
    PrincipalGrantsTag,
    Effect.gen(function* () {
      const cache = yield* Cache.makeWith(
        (key: string) => {
          const [organizationId = '', partyId = ''] = key.split('\u0000');
          return lookup(organizationId, partyId);
        },
        {
          capacity: 10_000,
          timeToLive: exit => (Exit.isSuccess(exit) ? ttl : Duration.zero),
        },
      );
      return (principal: RequestPrincipal) => {
        const key = keyOf(principal);
        return key === undefined
          ? Effect.succeed([])
          : Cache.get(cache, key).pipe(
              Effect.catchCause(cause =>
                Effect.logWarning(
                  'shop roles could not be resolved; granting none',
                  cause,
                ).pipe(Effect.as([] as readonly Permission[])),
              ),
            );
      };
    }),
  );

/**
 * The lookup every service but auth-service uses: `GET /api/member-grants` on
 * auth-service, behind the fleet's shared token, abandoned past `timeoutMs`:
 * a hung auth-service then costs a request its shop roles, never its answer.
 */
export const httpMemberGrantsLookup =
  (
    authUrl: string,
    timeoutMs: number,
  ): MemberGrantsLookup<UpstreamUnavailable, never> =>
  (organizationId, partyId) => {
    const unavailable = new UpstreamUnavailable({ upstream: 'auth-service' });
    const query = new URLSearchParams({ organizationId, partyId });
    return Effect.tryPromise({
      try: async signal => {
        const response = await fetch(
          `${authUrl.replace(/\/+$/, '')}/api/member-grants?${query}`,
          {
            headers: { [fleetToken.header]: fleetToken.token() },
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          },
        );
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as { permissions?: unknown };
        return Array.isArray(body.permissions)
          ? (body.permissions.filter(
              each => typeof each === 'string',
            ) as readonly Permission[])
          : [];
      },
      catch: () => unavailable,
    });
  };
