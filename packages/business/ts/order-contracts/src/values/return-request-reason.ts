/**
 * Why a buyer asks for a return (ADR 0090 §1): a closed set, so a vendor's
 * worklist can be read at a glance and a free-text note says the rest. A
 * contract, because the storefront offers it and order-service checks it.
 */
export const ReturnRequestReasons = [
  'damaged',
  'wrong-item',
  'not-needed',
  'other',
] as const;
export type ReturnRequestReason = (typeof ReturnRequestReasons)[number];
