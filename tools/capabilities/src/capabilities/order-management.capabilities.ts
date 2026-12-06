import type { Capability } from '../types.js';

export const orderManagementCapabilities: readonly Capability[] = [
  // The storefront checkout: no verb and no session permission. An anonymous
  // buyer starts the `checkout` recipe, which runs behind a crossing permission
  // no role holds (ADR 0080 §1).
  {
    id: 'order-management:checkout-group:checkout',
    oda: 'TMFC002',
    entities: [
      'order-management:checkout-group',
      'order-management:product-order',
      'payment-management:payment',
      'stock-management:reservation',
      'shipping-order-management:shipping-order',
    ],
    permissions: ['order-management:product-order:write'],
    screens: [
      'storefront:cart',
      'storefront:checkoutReview',
      'storefront:orderStatus',
    ],
    status: 'implemented',
    verticals: 'all',
  },
  // "Find my order" (ADR 0076 §6): a crossing only the storefront's own token
  // opens. The mailed link it sends is redeemed on the access page.
  {
    id: 'order-management:checkout-group:send-access-link',
    oda: 'TMFC002',
    entities: ['order-management:checkout-group'],
    permissions: ['order-management:checkout-group:send-access-link'],
    screens: ['storefront:orderFind', 'storefront:orderAccess'],
    status: 'implemented',
    verticals: 'all',
  },
  // Mi cuenta opening one of a signed-in buyer's receipts (#826): a one-time
  // access link for a group they placed, redeemed in place like a mailed one.
  {
    id: 'order-management:checkout-group:open-receipt',
    oda: 'TMFC002',
    entities: ['order-management:checkout-group'],
    permissions: ['order-management:checkout-group:open-receipt'],
    screens: ['storefront:account', 'storefront:orderStatus'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'order-management:product-order:cancel',
    oda: 'TMFC002',
    entities: ['order-management:product-order'],
    permissions: ['order-management:product-order:cancel'],
    screens: ['operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0089 (Discussion #613): goods back on a fulfilled order, part of it or
  // all, at the counter or after delivery — the verb starts the `return`
  // recipe, which refunds the share, restocks, credits an account sale and
  // settles; the credit note follows from the fiscal sweep.
  {
    id: 'order-management:product-order:return',
    oda: 'TMFC002',
    entities: [
      'order-management:product-order',
      'order-management:product-return',
      'payment-management:refund',
      'stock-management:stock-movement',
      'sales-management:account-movement',
      'settlement-management:commission-entry',
    ],
    permissions: [
      'order-management:product-order:return',
      'order-management:product-return:read',
    ],
    screens: ['operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0090 (#813): a storefront buyer asks to return goods with the
  // receipt's capability; the vendor accepts — starting the same `return`
  // recipe, over the counter or by courier — or declines, and the buyer is
  // mailed the decision.
  {
    id: 'order-management:return-request:accept',
    oda: 'TMFC002',
    entities: [
      'order-management:return-request',
      'order-management:product-return',
    ],
    permissions: [
      'order-management:return-request:read',
      'order-management:return-request:accept',
    ],
    screens: ['storefront:orderStatus', 'operation:return-request'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'order-management:return-request:decline',
    oda: 'TMFC002',
    entities: ['order-management:return-request'],
    permissions: ['order-management:return-request:decline'],
    screens: ['operation:return-request'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0081 (plan 4.7, 4.8): an order waits for a payment the seller
  // confirms; the receipt as a file is still planned (4.9).
  {
    id: 'order-management:product-order:set-payment-link',
    oda: 'TMFC002',
    entities: ['order-management:product-order'],
    permissions: ['order-management:product-order:set-payment-link'],
    screens: ['operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'order-management:product-order:attach-payment-evidence',
    oda: 'TMFC002',
    entities: ['order-management:product-order'],
    permissions: ['order-management:product-order:attach-payment-evidence'],
    screens: ['storefront:orderStatus', 'operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'order-management:product-order:confirm-payment',
    oda: 'TMFC002',
    entities: ['order-management:product-order'],
    permissions: ['order-management:product-order:confirm-payment'],
    screens: ['operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0092: a measured line adjusted before payment — the seller proposes
  // it, and the buyer's acceptance on the receipt starts the `adjustment`
  // recipe, which resizes the holds and rewrites the order.
  {
    id: 'order-management:product-order:adjust-lines',
    oda: 'TMFC002',
    entities: ['order-management:product-order'],
    permissions: ['order-management:product-order:adjust-lines'],
    screens: ['operation:product-order'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'order-management:product-order:adjustment',
    oda: 'TMFC002',
    entities: [
      'order-management:product-order',
      'stock-management:reservation',
    ],
    permissions: [
      'order-management:product-order:write',
      'stock-management:reservation:resize',
    ],
    screens: ['storefront:orderStatus'],
    status: 'implemented',
    verticals: 'all',
  },
];
