// The order status route's entry: only what its `page.tsx` takes (#566).
//
// A route imports its own entry, never `/server`: whatever a page's server
// module reaches, its `'use client'` modules included, is shipped as a client
// reference with that page, rendered or not. Through one barrel every page
// shipped every other page's islands — the order-status island and the
// `effect` behind it on the home page.

export { isAdjustmentOutcome } from '../lib/cart/adjustment-outcome';
export { isCancelOutcome } from '../lib/cart/cancel-outcome';
export { isEvidenceOutcome } from '../lib/cart/evidence-outcome';
export { isRatingOutcome } from '../lib/cart/rating-outcome';
export { isReturnRequestOutcome } from '../lib/cart/return-request-outcome';
export { OrderStatusPage } from '../lib/pages/order-status-page';
export { orderStatusMetadata } from '../lib/seo/route-metadata';
