import type { SliceDeclaration } from '../types.js';

/**
 * Getting a vendor order to its buyer: dispatch, delivery or return, and the
 * cash a courier collects on delivery
 * ([ADR 0070](../../../docs/adr/0070-fulfilment-and-cash-on-delivery.md)).
 *
 * **Active**, promoted by the commit that writes its store (#483):
 * fulfilment-service on `:3110` owns `fulfilment`, one Mongo database per
 * organization (`fulfilment_<organizationId>`), a fourth tenant store beside the
 * catalog's, stock's and sales'.
 *
 * A vendor's reads and verbs are a session bound to their organization; a
 * flow's steps — open, hold and release, withdraw, the dispatch pivot — are
 * crossings with the vendor named in a header, each on its own permission. A
 * move past dispatch announces itself from the organization's own outbox for the
 * delivery flow that waits on it (#488) and the vendor's open tabs.
 */
export const fulfilmentSlice: SliceDeclaration = {
  name: 'fulfilment',
  status: 'active',
  domains: ['shipping-order-management'],
  stores: [
    {
      name: 'fulfilment',
      plane: 'tenant',
      hosts: ['shipping-order-management'],
      partitioning: 'per-organization',
      truth: 'system-of-record',
    },
    // The crossing routes' `Idempotency-Key` records (ADR 0068), in one
    // database for stock's reason: a key names no organization.
    {
      name: 'fulfilment-idempotency',
      plane: 'control',
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
  ],
  deployments: ['fulfilment-service'],
  coDeployedWith: [],
  exposedAPIs: [
    'GET|POST /api/shipping-order',
    'GET /api/shipping-order/:id',
    'GET /api/shipping-order/$metadata',
    'POST|DELETE /api/shipping-order/:id/hold',
    'POST /api/shipping-order/:id/withdrawal',
    'POST /api/shipping-order/:id/dispatch-step',
    'POST /api/shipping-order/:id/dispatch',
    // The same verb over the worklist's selection (ADR 0035, #534).
    'POST /api/shipping-order/dispatch',
    // The guide a parcel leaves with, and the courier dictionary it is picked
    // from (ADR 0081 §10–§11).
    'POST /api/shipping-order/:id/record-guide',
    'GET /api/courier',
    'POST /api/shipping-order/:id/record-delivery',
    'POST /api/shipping-order/:id/record-refusal',
    'POST /api/shipping-order/:id/record-return',
    // A return a courier collects: the flow opens it, the vendor records it
    // collected and received (ADR 0090 §4).
    'POST /api/shipping-order/pickup',
    'POST /api/shipping-order/:id/record-pickup',
    'POST /api/shipping-order/:id/record-receipt',
  ],
  dependantAPIs: [
    'GET /api/config/:service',
    // ⚠️ **A vendor's dispatch starts the delivery flow, which this slice is
    // also a participant in** — the cycle order-service's cancellation makes,
    // for the same reason: a dispatch's authority is the vendor's session,
    // verifiable only here (ADR 0070).
    'POST /api/flow/delivery',
  ],
  publishedEvents: [
    'shipping-order.dispatched',
    'shipping-order.delivered',
    'shipping-order.refused',
    'shipping-order.returned',
    'shipping-order.picked-up',
    'shipping-order.received',
  ],
  subscriptions: [],
};
