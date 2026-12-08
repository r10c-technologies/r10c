import type { SliceDeclaration } from '../types.js';

/**
 * The storefront's backend: the shared catalog vocabulary, and the published
 * catalog projected from every vendor's tenant storage.
 *
 * Two stores in one plane, and the pair is the point. `catalog-reference` is
 * **system-of-record** — brands, categories and dictionary terms, authored by
 * the operator — while `published-catalog` is `projection-of:catalog`. A store
 * carries exactly one `truth`, which is precisely why these are two stores and
 * therefore two domains rather than one "catalog" module.
 *
 * This slice is the **writer of the projection**, not the slice that authored
 * the offering. marketplace-admin emits `catalog.published`; this one consumes
 * it and writes its own store. That keeps the public read host out of tenant
 * storage entirely, which is what ADR 0009's isolation argument actually
 * requires — a platform-plane reader that could reach a tenant database would
 * delete the property the plane split exists for.
 *
 * It also settles the shape ADR 0020 predicted when it retired "plane-hosts" as
 * the topology axis: ownership is the axis, and a slice may own stores in more
 * than one plane.
 */
export const marketplaceSlice: SliceDeclaration = {
  name: 'marketplace',
  status: 'active',
  domains: ['catalog-reference', 'marketplace-catalog', 'marketplace-vendor'],
  stores: [
    {
      name: 'catalog-reference',
      plane: 'platform',
      hosts: ['catalog-reference'],
      partitioning: 'single',
      truth: 'system-of-record',
    },
    {
      name: 'published-catalog',
      plane: 'platform',
      hosts: ['marketplace-catalog'],
      partitioning: 'single',
      // Derived data, and never merged into: republishing replaces the record
      // wholesale, because a projection with a partial update path drifts from
      // its source in ways nothing detects.
      truth: 'projection-of:catalog',
    },
    {
      name: 'published-vendor',
      plane: 'platform',
      hosts: ['marketplace-vendor'],
      partitioning: 'single',
      truth: 'projection-of:auth',
    },
    {
      // What buyers' orders say about offerings, folded off the `order`
      // store's announcements: pair counts and one record per order for what
      // sells together (ADR 0087), and each offering's sum and count of stars
      // with each order line's last rating (ADR 0094). One projection of one
      // source, widened as its readers grew, so the two can never disagree
      // about what the order store said. No entity, so it hosts no domain, as
      // `flow-status` hosts none.
      name: 'order-signals',
      plane: 'platform',
      hosts: [],
      partitioning: 'single',
      truth: 'projection-of:order',
    },
  ],
  deployments: ['marketplace-service'],
  coDeployedWith: [],
  // Reads are unauthenticated and writes are permission-gated: the storefront
  // serves anonymous traffic and must read the catalog without a session, while
  // only an operator authors the vocabulary. `published-offering` is read-only
  // over HTTP by construction — its only writer is the projector, and a POST
  // would be the second writer `truth: projection-of:` forbids.
  exposedAPIs: [
    'GET /api/published-offering{,/:id}',
    'GET /api/published-offering/$metadata',
    'GET /api/published-offering/$facets',
    'GET /api/published-vendor{,/:id}',
    'GET /api/published-vendor/$metadata',
    // What buyers bought together with an offering, as ids (ADR 0087).
    'GET /api/purchase-affinity/:offeringId',
    // How buyers rated these offerings, past the minimum (ADR 0094).
    'GET /api/offering-rating',
    // The operator's holds, created and released and never edited, and which
    // offerings one is in force on, ids only (ADR 0099).
    'GET|POST /api/offering-hold',
    'GET /api/offering-hold/:id',
    'GET /api/offering-hold/$metadata',
    'POST /api/offering-hold/:id/release',
    'GET /api/held-offering',
    // Which sellers are suspended, ids only: the served read never names one
    // (ADR 0097).
    'GET /api/suspended-vendor',
    'GET|POST /api/device-model',
    'GET|PUT|DELETE /api/device-model/:id',
    'GET /api/device-model/$metadata',
    'POST /api/device-model/retire',
    'POST /api/device-model/restore',
    'GET|POST /api/product-brand',
    'GET|PUT|DELETE /api/product-brand/:id',
    'GET /api/product-brand/$metadata',
    'POST /api/product-brand/retire',
    'POST /api/product-brand/restore',
    'GET|POST /api/product-category',
    'GET|PUT|DELETE /api/product-category/:id',
    'GET /api/product-category/$metadata',
    'POST /api/product-category/retire',
    'POST /api/product-category/restore',
    'GET|POST /api/dictionary-term',
    'GET|PUT|DELETE /api/dictionary-term/:id',
    'GET /api/dictionary-term/$metadata',
  ],
  dependantAPIs: ['GET /api/config/:service'],
  publishedEvents: [],
  subscriptions: [
    // Work: the projection is this slice's system of record for the published
    // catalog, so a message lost while it restarts is an offering the
    // storefront never shows and nothing can notice.
    {
      // One pattern, both names — so publications and unpublications share a
      // queue and therefore an order. `x-delivery-limit` and the queue name are
      // immutable once the queue exists, so this is settled here or by a
      // `dev:reset`.
      event: 'catalog.*',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'natural',
      dedupeReason:
        'A publication is a full-document upsert keyed on the offering id, so ' +
        're-applying one writes the same document. An unpublication is a ' +
        'delete, which is idempotent but NOT order-free — so the projector ' +
        'compares the event`s publishedAt against the stored record and ' +
        'ignores anything older. Without that guard a redelivered ' +
        'unpublication could remove a listing a newer publication had just ' +
        'restored, permanently and with every probe green.',
    },
    {
      event: 'organization.*',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'natural',
      dedupeReason:
        'An announcement is a full-document replace keyed on the vendor id, so ' +
        're-applying one writes the same document. It is NOT order-free — a ' +
        'redelivered older name would overwrite a rename — so the projector ' +
        'replaces only a record announced no later than the event, as one ' +
        'conditional upsert against a unique index on vendorId (ADR 0061).',
    },
    // Work, and claimed in the inbox: a pair count is an increment, so a
    // redelivery must be recognised, not merely tolerated. A pair counts only
    // a paid order — a checkout places its order before its pivot and deletes
    // it, announcing nothing, when a later step fails — so the lines and the
    // payment are joined on the order id; the store's per-order record decides
    // which of the four arrived first (ADR 0087 §4).
    {
      event: 'order.placed',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
    {
      event: 'payment.captured',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
    {
      event: 'order.payment-confirmed',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
    {
      event: 'order.cancelled',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
    // A rating is a sum and a count, so a redelivery must be recognised; the
    // line's record orders a replaced rating on its version (ADR 0094).
    {
      event: 'order.rated',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
  ],
};
