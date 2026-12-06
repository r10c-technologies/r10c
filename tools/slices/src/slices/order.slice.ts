import type { SliceDeclaration } from '../types.js';

/**
 * Order capture: one checkout becomes one `ProductOrder`, whatever the basket
 * spans.
 *
 * The multi-vendor case rides on vendor-tagged embedded lines rather than on
 * splitting the order, so the buyer gets one receipt and settlement still
 * aggregates per vendor. The accepted cost is that "orders for vendor X" is a
 * query into an array rather than a top-level filter.
 *
 * The **cart is not a store**. It is a cookie, so the storefront's first
 * response is correct without a round trip — and so the fleet keeps zero
 * anonymous write surfaces.
 *
 * This slice is the reason ADR 0023 exists: it is platform plane, it must
 * reserve stock in a tenant store, and the buyer's session carries no
 * organization.
 *
 * **Promoted to `active` by the commit that wrote the store** (#151):
 * order-service on `:3105`.
 *
 * ⚠️ **It reserves nothing itself, and `dependantAPIs` is now empty of stock.**
 * The reserve-then-write flow is a saga, and the coordinator dispatches both
 * halves — so this slice is a *participant* rather than a caller
 * ([ADR 0052](../../../docs/adr/0052-the-checkout-saga.md)). Its writes accept a
 * crossing token and no session, because the buyer behind a checkout holds no
 * grant over the receipt written on their behalf; its reads accept a session and
 * no token. One route, one credential, each way.
 *
 * ⚠️ **It is now also a *caller*, and of a flow it participates in.** The
 * cancellation saga's first and last steps are writes to this store, and the
 * flow is started from here — because a cancellation's authority is a buyer's
 * signed capability or a vendor's session, and neither is verifiable anywhere
 * but where the order lives. The cycle is accepted deliberately: letting the
 * coordinator check it would put an order's authorization rule in a slice that
 * declares no domain ([ADR 0058](../../../docs/adr/0058-the-order-after-payment.md) §6).
 *
 * So there are **three** credentials on this surface rather than two. A vendor
 * or operator cancels with a session and a verb permission; a buyer cancels with
 * the nonce from their receipt and no session at all; the saga's own steps take
 * a crossing token. Each route still accepts exactly one.
 */
export const orderSlice: SliceDeclaration = {
  name: 'order',
  status: 'active',
  domains: ['order-management'],
  stores: [
    {
      name: 'order',
      plane: 'platform',
      hosts: ['order-management'],
      partitioning: 'single',
      truth: 'system-of-record',
    },
    // The bytes of a payment receipt (ADR 0081 §8): a directory in the lab, a
    // bucket in the cloud — an engine of its own, so a store of its own. It
    // holds files, not entities; the record of each lives in `order`.
    {
      name: 'payment-evidence',
      plane: 'platform',
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
  ],
  deployments: ['order-service'],
  coDeployedWith: [],
  exposedAPIs: [
    'GET|POST /api/product-order',
    'GET|DELETE /api/product-order/:id',
    'GET /api/product-order/$metadata',
    'POST /api/product-order/:id/cancel',
    'POST /api/product-order/:id/buyer-cancellation',
    'POST|DELETE /api/product-order/:id/cancelling',
    'POST /api/product-order/:id/confirmed',
    // A payment-link order (ADR 0081): the checkout's commit point for it, a
    // crossing; the seller's two verbs, behind a session; and the provider
    // dictionary their form offers.
    'POST /api/product-order/:id/awaiting-payment',
    'POST /api/product-order/:id/confirm-payment',
    'POST /api/product-order/:id/set-payment-link',
    'GET /api/payment-link-provider',
    // A payment receipt (ADR 0081 §6): the buyer attaches and reads one by the
    // receipt capability, the seller by a verb and a narrowed read.
    'POST /api/product-order/:id/buyer-payment-evidence',
    'GET /api/product-order/:id/buyer-payment-evidence/:evidenceId',
    'POST /api/product-order/:id/attach-payment-evidence',
    'GET /api/product-order/:id/payment-evidence/:evidenceId',
    'POST /api/product-order/:id/dispatched',
    'POST /api/product-order/:id/closed',
    // A return (ADR 0089): the vendor's verb, behind a session; the return
    // flow's claim, its release and its settle, crossings; and the vendor's
    // narrowed read of the returns themselves.
    'POST /api/product-order/:id/return',
    'GET|POST /api/product-return',
    'GET|DELETE /api/product-return/:id',
    'GET /api/product-return/$metadata',
    'POST /api/product-return/:id/settlement',
    // A buyer's return request (ADR 0090): asked and withdrawn by the
    // receipt's capability, decided by the vendor's two verbs.
    'POST /api/product-order/:id/buyer-return-request',
    'GET /api/return-request',
    'GET /api/return-request/:id',
    'GET /api/return-request/$metadata',
    'POST /api/return-request/:id/accept',
    'POST /api/return-request/:id/decline',
    'POST /api/return-request/:id/buyer-withdrawal',
    // A buyer rates a fulfilled order's products with the receipt (ADR 0094).
    'POST /api/product-order/:id/buyer-rating',
    // A measured line adjusted before payment (ADR 0092): the seller's verb,
    // the buyer's answer by the receipt's capability, and the adjustment
    // flow's claim, its compensation and its commit point.
    'POST /api/product-order/:id/adjust-lines',
    'POST /api/product-order/:id/buyer-adjustment-acceptance',
    'POST /api/product-order/:id/buyer-adjustment-rejection',
    'POST|DELETE /api/product-order/:id/adjustment/:adjustmentId/claim',
    'POST /api/product-order/:id/adjustment/:adjustmentId/application',
    'GET|POST /api/checkout-group',
    'GET|DELETE /api/checkout-group/:id',
    'GET /api/checkout-group/$metadata',
    'GET /api/checkout-group/:id/buyer-receipt',
    // The buyer's way back (ADR 0076 §6): the checkout's receipt mail, a
    // mailed link's redemption, "find my order", the storefront's one
    // crossing into this slice, and Mi cuenta opening a receipt (#826).
    'POST /api/checkout-group/:id/receipt-mail',
    'POST /api/checkout-group/:id/open-receipt',
    'POST /api/checkout-group/access',
    'POST /api/checkout-group/send-access-link',
  ],
  dependantAPIs: [
    'GET /api/config/:service',
    // ⚠️ **This slice starts a flow it is also a participant in.** A
    // cancellation's authority is a buyer's signed capability or a vendor's
    // session, and neither is verifiable anywhere but where the order lives —
    // so the check happens here and the coordinator is called from here, making
    // order-service the third holder of that inbound secret beside the
    // storefront and sales-service
    // ([ADR 0058](../../../docs/adr/0058-the-order-after-payment.md) §6).
    'POST /api/flow/cancellation',
    // The same holds for a return: the vendor's session is verified here.
    'POST /api/flow/return',
    // And for an adjustment: the buyer's capability is verified here.
    'POST /api/flow/adjustment',
  ],
  // `order.payment-confirmed` exists because the checkout flow waits on it
  // (ADR 0068, ADR 0081 §4).
  publishedEvents: [
    'order.placed',
    'order.payment-confirmed',
    'order.dispatched',
    'order.fulfilled',
    'order.cancelled',
    // A return settled (ADR 0089): settlement reverses its share, and the
    // realtime slice moves the order's open pages.
    'order.returned',
    // A request asked, decided or withdrawn (ADR 0090): the realtime slice
    // moves the vendor's worklist and the buyer's open receipt.
    'order.return-requested',
    'order.return-request-decided',
    // An adjustment applied (ADR 0092 §4): the realtime slice moves the
    // vendor's order and the buyer's open receipt.
    'order.adjusted',
    // A line rated (ADR 0094): marketplace-service folds the stars into the
    // per-offering average the storefront shows.
    'order.rated',
  ],
  subscriptions: [
    // `inbox`: advancing an order's state on a capture is not a rewrite of the
    // same value, so a redelivery must be recognised rather than survived.
    //
    // ⚠️ **A refused capture is not consumed, and since ADR 0068 not published
    // either.** A capture that
    // refuses is the checkout saga's pivot refusing, which compensates the flow
    // synchronously — and the compensation *deletes* the order. A consumer
    // setting `status = 'cancelled'` on that same order would be racing its own
    // deletion, and whichever won would be arbitrary
    // ([ADR 0054](../../../docs/adr/0054-capture-is-the-pivot-and-the-bus-carries-what-follows.md)).
    {
      event: 'payment.captured',
      mode: 'work',
      maxAttempts: 5,
      dedupe: 'inbox',
    },
  ],
};
