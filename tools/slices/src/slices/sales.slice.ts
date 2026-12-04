import type { SliceDeclaration } from '../types.js';

/**
 * How a vendor sells: the channels a sale can originate through.
 *
 * The slice exists because the platform had exactly one implicit channel — the
 * marketplace storefront — and no vocabulary to say so, which left a vendor
 * selling in their own shop with nowhere to record it
 * ([ADR 0024](../../../../docs/adr/0024-selling-through-a-vendors-own-channel.md)).
 *
 * What it deliberately does **not** own is the order. TM Forum models an
 * in-store sale as a channel on the same `ProductOrder` rather than a second
 * kind of order, so a counter sale is captured by the `order` slice through its
 * existing `POST /api/product-order` and pays through the `payment` slice
 * unchanged. This slice adds a vocabulary those two reference by a denormalized
 * copy; it is not a parallel sales pipeline, and it is not a second writer of
 * anything.
 *
 * That is also why there is no crossing here. A vendor at a counter never writes
 * the platform-plane `order` store directly — it calls the owning slice — so
 * "a slice writes only the stores it owns" holds without amendment, and
 * ADR 0023's mechanism stays the single named path it was written to be.
 *
 * **Tenant plane**, because a channel is per-vendor and never merges. The
 * inverse of `catalog-reference`, which is platform plane precisely because a
 * marketplace has to merge brands and categories into one browse tree.
 *
 * Its own store rather than a corner of `catalog`: two domains in one store is a
 * binding, and a vendor's channel configuration has no reason to be permanently
 * welded to their product catalog.
 */
export const salesSlice: SliceDeclaration = {
  name: 'sales',
  status: 'active',
  domains: ['sales-management'],
  stores: [
    {
      name: 'sales',
      plane: 'tenant',
      hosts: ['sales-management'],
      partitioning: 'per-organization',
      truth: 'system-of-record',
    },
    // The saves' `Idempotency-Key` records (ADR 0068), in one database for
    // stock's reason: a key names no organization. Not entity records.
    {
      name: 'sales-idempotency',
      plane: 'control',
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
    // Which vendors a storefront buyer is linked to (ADR 0093 §3): an index
    // of `(partyId, organizationId)` and nothing else — the link and its
    // terms stay on the vendor's own record in `sales_<id>`, and a row the
    // record does not confirm is dropped by every reader. Control plane: it
    // is the platform's record of who buys from whom, read by nobody else.
    {
      name: 'sales-buyer-link',
      plane: 'control',
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
  ],
  deployments: ['sales-service'],
  coDeployedWith: [],
  exposedAPIs: [
    'GET|POST /api/sales-channel',
    'GET|PUT|DELETE /api/sales-channel/:id',
    // The affordance document the back office's generated screens read to
    // decide whether a Save exists at all (ADR 0026).
    'GET /api/sales-channel/$metadata',
    // The till's one write, the `sell` verb. It persists nothing here: it
    // starts the checkout saga, which reserves, writes the order and captures
    // through the slices that own those stores (ADR 0056).
    'POST /api/sales-channel/:id/sell',
    // A vendor's own customers, their prices and their account (ADR 0088).
    // No `DELETE`: a customer every order names is retired, never removed.
    'GET|POST /api/customer',
    'GET|PUT /api/customer/:id',
    'GET /api/customer/$metadata',
    'POST /api/customer/:id/set-prices',
    'POST /api/customer/:id/set-credit-limit',
    'POST /api/customer/:id/record-payment',
    'POST /api/customer/:id/refund-credit',
    // Interest forgiven (ADR 0091 §4).
    'POST /api/customer/:id/waive-interest',
    // The statement mailed to the address on file (ADR 0088 §9).
    'POST /api/customer/:id/send-statement',
    'GET /api/customer/:id/statement',
    // Read-only: a balance moves by the ledger, never by a save.
    'GET /api/customer-account',
    'GET /api/customer-account/:id',
    'GET /api/customer-account/$metadata',
    'GET /api/account-movement',
    'GET /api/account-movement/:id',
    'GET /api/account-movement/$metadata',
    // A vendor's customers loaded from a sheet (ADR 0088 §8): read-only
    // records, written by the one unbound verb.
    'GET /api/customer-import',
    'GET /api/customer-import/:id',
    'GET /api/customer-import/$metadata',
    'POST /api/customer-import/import',
    'POST /api/customer-import/import-prices',
    // The checkout's two crossings into a customer's account: a sale on
    // account charged and, on compensation, reversed.
    'POST /api/customer-account/charge',
    'DELETE /api/customer-account/charge/:id',
    // A return's credit to the account of a sale on account (ADR 0089 §5).
    'POST /api/customer-account/credit',
    // A storefront buyer's link to a vendor's customer (ADR 0093 §3): the
    // vendor invites and ends it, the buyer redeems and ends it, reads
    // their own accounts, and the coordinator reads their terms.
    'POST /api/customer/:id/invite-buyer',
    'POST /api/customer/:id/unlink-buyer',
    'GET /api/buyer-link',
    'GET /api/buyer-link/:id/statement',
    'POST /api/buyer-link/redeem',
    'POST /api/buyer-link/:id/unlink',
    'POST /api/customer-account/terms',
  ],
  dependantAPIs: [
    'GET /api/config/:service',
    'POST /api/flow/checkout',
    'GET /api/published-offering',
    // The name a vendor's statement and invitation are signed with.
    'GET /api/published-vendor',
  ],
  publishedEvents: [],
  subscriptions: [],
};
