import { PROBLEM_CONTENT_TYPE, problemOf } from '@entifix/core';
import { RateLimited } from '@r10c/business-ts-common';

/**
 * The edge's route table — the one source both the local Envoy config and the
 * cluster's Envoy Gateway manifests are rendered from
 * ([ADR 0072](../../../docs/adr/0072-the-realtime-slice-flow-status-and-the-edge.md)).
 *
 * A server-sent stream cannot cross a Next route handler, so the browser no
 * longer reaches Next directly: the edge owns the origins the browser, Zitadel's
 * redirects, config-service's origin rows and the e2e base URLs all name, and
 * Next moves to the origin + 200.
 */

/** One browser-facing origin and the Next app behind it. */
export interface Origin {
  /** The port the browser names, `300N`. Owned by the edge. */
  readonly origin: number;
  /** The Nx project, unscoped — also the cluster `Service` name. */
  readonly app: string;
  /** Its public hostname's first label in a cluster: `<host>.<domain>`. */
  readonly host: string;
}

export const ORIGINS: readonly Origin[] = [
  { origin: 3000, app: 'marketplace-app', host: 'shop' },
  { origin: 3001, app: 'back-office-app', host: 'office' },
];

/**
 * The identity provider's public hostname in a cluster, and what is behind it
 * (ADR 0018): the hosted login under its own prefix, Zitadel everywhere else.
 * The lab reaches both on their NodePorts instead, so only the cluster routes
 * them.
 */
export const IDENTITY = {
  host: 'id',
  app: 'zitadel',
  port: 8080,
  login: { app: 'zitadel-login', port: 3000, prefix: '/ui/v2/login' },
} as const;

/**
 * The domain the rendered manifests name until the up command substitutes the
 * real one (`tools/infra`). `.invalid` is reserved (RFC 2606), so a manifest
 * applied without the substitution can never answer for anyone's real name.
 */
export const DOMAIN_PLACEHOLDER = 'r10c.invalid';

/**
 * The edge's public address until the up command substitutes the one
 * `infra/gcp` reserved (`tofu output edge_address`). TEST-NET-1 (RFC 5737), so
 * an unsubstituted manifest can claim no one's address.
 */
export const ADDRESS_PLACEHOLDER = '192.0.2.1';

/** A public hostname under the placeholder domain. */
export const publicHost = (host: string): string =>
  `${host}.${DOMAIN_PLACEHOLDER}`;

/**
 * Where Next listens behind an origin: `320N`. Derived, never written down a
 * second time, so the two cannot drift apart.
 */
export const UPSTREAM_OFFSET = 200;
export const upstreamOf = (origin: Origin): number =>
  origin.origin + UPSTREAM_OFFSET;

/**
 * The realtime slice's prefix, routed to realtime-service on every origin.
 *
 * `prefix` is matched element-wise — `/api/realtime` and `/api/realtime/…`,
 * never `/api/realtimeX` — which is Gateway API's `PathPrefix` and Envoy's
 * `path_separated_prefix`, so the two renderings mean the same thing.
 */
export const REALTIME = {
  app: 'realtime-service',
  prefix: '/api/realtime',
  stream: '/api/realtime/stream',
  port: 3191,
} as const;

/**
 * The push heartbeat, in seconds: how often an idle stream sends a comment
 * frame. Mirrors `PUSH_HEARTBEAT` in `@entifix/service-shell/push/sse`, and
 * `@r10c/docs-check` fails when the installed release moves it.
 */
export const HEARTBEAT_S = 15;

/**
 * Every idle timeout on the path, in seconds. More than twice the heartbeat, so
 * one lost frame never closes a healthy stream.
 */
export const IDLE_TIMEOUT_S = 45;

/**
 * Where the local edge reaches the host's processes from inside its container.
 * `serve.sh` maps it with `--add-host=host.docker.internal:host-gateway`, which
 * Docker Desktop already provides and a Linux runner needs.
 */
export const LOCAL_UPSTREAM_HOST = 'host.docker.internal';

/** The container `serve.sh` runs, and `edge:free-ports` removes. */
export const CONTAINER = 'r10c-edge';

/**
 * A public route the edge meters per client (#837): `perMinute` requests a
 * minute from one address, then `429 rateLimited` until the bucket refills.
 * `path` is a full-path regular expression (RE2), locale prefix included, so
 * Envoy's `safe_regex` and Envoy Gateway's `RegularExpression` mean the same
 * thing.
 */
export interface RateLimit {
  readonly name: string;
  /** The origins it applies on, by their app. */
  readonly apps: readonly string[];
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly perMinute: number;
}

/** An optional `/<locale>` ahead of a storefront path. */
const LOCALE = '(/[a-z]{2})?';

/**
 * The public routes that close ADR 0058's residual: what an anonymous caller
 * can repeat to guess a capability, mail a stranger or start sign-ins. Each
 * limit sits well above what a Playwright suite sends, because in the lab
 * every client shares Docker's NAT address and so one bucket.
 */
export const RATE_LIMITS: readonly RateLimit[] = [
  {
    name: 'order-find',
    apps: ['marketplace-app'],
    method: 'POST',
    path: `^${LOCALE}/order/(find|access)$`,
    perMinute: 10,
  },
  {
    name: 'order-status',
    apps: ['marketplace-app'],
    method: 'POST',
    path: `^${LOCALE}/order/status/[^/]+$`,
    perMinute: 60,
  },
  {
    name: 'cart-review',
    apps: ['marketplace-app'],
    method: 'POST',
    path: `^${LOCALE}/cart/review$`,
    perMinute: 20,
  },
  {
    name: 'oidc-start',
    apps: ['marketplace-app', 'back-office-app'],
    method: 'GET',
    path: '^/api/auth/oidc/start$',
    perMinute: 30,
  },
];

/** The limits one origin meters. */
export const rateLimitsOf = (origin: Origin): readonly RateLimit[] =>
  RATE_LIMITS.filter(limit => limit.apps.includes(origin.app));

/** The answer a metered request gets: the fleet's problem body. */
export const RATE_LIMITED = {
  status: 429,
  code: new RateLimited().code,
  contentType: PROBLEM_CONTENT_TYPE,
  /** Seconds: one bucket's fill interval, the longest wait there can be. */
  retryAfter: 60,
} as const;

/**
 * The problem body, as the text both renderings serve: `problemOf` over the
 * typed failure, so a browser decodes it as `rateLimited` and translates it.
 */
export const rateLimitedBody = (): string =>
  JSON.stringify(problemOf(new RateLimited(), { status: RATE_LIMITED.status }));
