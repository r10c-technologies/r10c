import type { SliceDeclaration } from '../types.js';

/**
 * Physical availability, per vendor.
 *
 * Its store is tenant plane and per-organization, exactly like the catalog's —
 * and deliberately **not** the same store. A product definition is owned by
 * product-configuration-management and a quantity by stock-management, so one
 * record written by two domains is the coupling the decomposition exists to
 * prevent. Physically that is `stock_<organizationId>` beside
 * `tenant_<organizationId>`: two database handles, which makes one-writer a
 * property of the connection rather than of review.
 *
 * Declared as its own slice ahead of any process, because the reservation path
 * is the one part of this system with a genuinely different scale profile —
 * every checkout writes it, while catalog authoring is occasional. Recording
 * the ownership early is what made promoting it a `deployments` edit rather
 * than a boundary negotiation.
 *
 * **Promoted to `active` by the commit that wrote the store** (#150): stock-service
 * on `:3108` records movements into the append-only ledger and folds them onto
 * `StockItem` with `$inc`, in one transaction.
 *
 * `POST /api/reservation` is the fleet's **one** platform→tenant crossing (#73).
 * It cannot resolve the organization from the session — a buyer holds none, and
 * the vendor comes from the item — so it takes an explicit `x-organization-id`
 * honoured only behind a service token *and* `stock-management:reservation:write`,
 * and it accepts no session at all ([ADR 0023](../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
 * The reservation reads beside it are ordinary session-guarded tenant reads;
 * one route, one credential, each way.
 *
 * A hold's two ends followed on the same crossing (#227): `DELETE` releases and
 * `POST …/conversion` converts, each with its **own** permission rather than a
 * `reservation:*` wildcard — releasing gives a claim back, converting consumes
 * the goods, and collapsing them would let the weaker act carry the stronger
 * one's authority. A boot fiber expires what nobody finished, which is what
 * makes `expiresAt` mean anything at all.
 */
export const stockSlice: SliceDeclaration = {
  name: 'stock',
  status: 'active',
  domains: ['stock-management'],
  stores: [
    {
      name: 'stock',
      plane: 'tenant',
      hosts: ['stock-management'],
      partitioning: 'per-organization',
      truth: 'system-of-record',
    },
    // The crossing routes' `Idempotency-Key` records (ADR 0068). One database,
    // not one per tenant: a key names no organization, and the tenant handle is
    // resolved only after the guard has run. Not entity records, so no hosts.
    {
      name: 'stock-idempotency',
      plane: 'control',
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
  ],
  deployments: ['stock-service'],
  coDeployedWith: [],
  exposedAPIs: [
    'GET /api/stock-item',
    'GET /api/stock-item/:id',
    'GET|POST /api/stock-movement',
    'GET /api/stock-movement/:id',
    'GET|POST /api/reservation',
    'GET|DELETE /api/reservation/:id',
    'POST /api/reservation/:id/conversion',
    // A measured adjustment resizing a hold, and giving its old size back
    // (ADR 0092 §4).
    'POST|DELETE /api/reservation/held/:reference/resize',
    'POST /api/stock-restoration',
    // The served affordance documents (ADR 0026), which the back office's
    // generated screens read to decide whether a Save exists at all. Listed
    // because they are how a client learns this service has no write for two of
    // its three entities — the absence is the contract, not an omission.
    'GET /api/stock-item/$metadata',
    'GET /api/stock-movement/$metadata',
    'GET /api/reservation/$metadata',
  ],
  dependantAPIs: ['GET /api/config/:service'],
  // Every counter move, from the outbox of the organization's own `stock_<id>`
  // database, so an open back-office tab sees availability move (#481).
  //
  // And every ledger line, as a whole fact, for the modules that keep books
  // from stock (ADR 0078 §2) — a second event, so the counter a browser
  // receives never carries one.
  publishedEvents: ['stock-item.changed', 'stock-movement.recorded'],
  subscriptions: [],
};
