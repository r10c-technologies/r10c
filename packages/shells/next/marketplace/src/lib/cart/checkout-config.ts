/**
 * Where checkout is started, and what it presents to start it.
 *
 * ⚠️ **Server-only, and that is load-bearing rather than tidy.** The token below
 * is the coordinator's inbound crossing secret; a browser holding it could start
 * a flow that writes an order. Nothing in this module may be imported from a
 * client component, which `checkout-action.ts`'s `'use server'` guarantees for
 * its own caller.
 *
 * Read from the environment at module scope, like every other service address in
 * the fleet, rather than through config-service's client. The storefront's other
 * addresses go through the configuration store because they are *entity* URIs an
 * adapter composes; this is one fixed path and one secret, and routing it
 * through a store would put the secret in a document `GET /api/config` reports.
 *
 * ⚠️ **A `*_SERVICE_URL` is the service's origin**, with no `/api` — the name and
 * the value the cluster's `fleet-env` sets for every Next shell, and what the
 * back office's proxies and the fleet suite read. Each root below appends the
 * path itself, so the lab default and a deployed value cannot disagree about it.
 */

/** A service's API root: its origin from the environment, or the lab's. */
const apiRoot = (variable: string, port: number): string =>
  `${(process.env[variable] ?? `http://localhost:${String(port)}`).replace(
    /\/+$/,
    '',
  )}/api`;

/** transaction-service's API root, server-side. */
export const checkoutServiceUrl = (): string =>
  apiRoot('TRANSACTION_SERVICE_URL', 3103);

/**
 * The token the storefront presents to start a flow on the coordinator.
 *
 * ⚠️ **Not a participant token.** It starts a flow; it does not write a vendor's
 * stock. transaction-service holds those separately, so a leak here cannot reach
 * a tenant store ([ADR 0023](../../../../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
 *
 * The dev default matches config-service's seed. A deployment that has not set
 * the variable is therefore running the documented development secret, which is
 * the same trade every other `*_TOKEN` default in this fleet makes — visible in
 * the seed, and rotated by setting the variable.
 */
export const coordinatorCrossingToken = (): string =>
  process.env['COORDINATOR_CROSSING_TOKEN'] ??
  'dev-flow-crossing-token-change-me';

/**
 * The storefront's own crossing token for order-service — it opens "find my
 * order" and nothing else, and is never the coordinator's token above
 * (ADR 0076 §6). The dev default matches config-service's seed row
 * `order-service service.storefrontToken`, for the reason given above.
 */
export const orderLookupToken = (): string =>
  process.env['ORDER_LOOKUP_TOKEN'] ?? 'dev-storefront-lookup-token-change-me';

/**
 * order-service's API root, server-side — where a buyer's own cancel is
 * presented.
 *
 * ⚠️ **No token goes with it, and that is the whole design.** The buyer's
 * authority is the nonce in their receipt cookie, whose SHA-256 digest the order
 * itself carries; order-service compares against that. A crossing token here
 * would be a second, stronger credential on a route that must accept exactly one
 * ([ADR 0058](../../../../../../docs/adr/0058-the-order-after-payment.md) §4).
 *
 * ⚠️ **The storefront talks to order-service directly rather than through a
 * proxy**, because it mounts none: it has no session to carry and nothing to
 * add. The call is made from a `'use server'` action, so the address never
 * reaches the browser either way.
 */
export const orderServiceUrl = (): string => apiRoot('ORDER_SERVICE_URL', 3105);

/**
 * Where realtime-service answers a flow's status, server to server: the
 * settle action reads it to confirm a checkout completed before it writes the
 * receipt, presenting the flow's capability (ADR 0072).
 */
export const realtimeServiceUrl = (): string =>
  apiRoot('REALTIME_SERVICE_URL', 3191);

/**
 * marketplace-service's API root, server-side — where the learned companions
 * of an offering are read (ADR 0087 §5). Its entity reads go through the
 * configuration store like every adapter's; this is one fixed path.
 */
export const marketplaceServiceUrl = (): string =>
  apiRoot('MARKETPLACE_SERVICE_URL', 3100);

/**
 * sales-service's API root, server-side — where a signed-in buyer's accounts
 * with vendors are read, on the buyer's own session (ADR 0093 §5).
 */
export const salesServiceUrl = (): string => apiRoot('SALES_SERVICE_URL', 3109);
