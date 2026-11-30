/**
 * Where a line's price came from: the published list price, a volume tier
 * the quantity reached (ADR 0082 §8), or the price a vendor agreed with one
 * customer (ADR 0088 §2). Here rather than in the sales domain because the
 * order line records it, and the order may not import that domain.
 */
export const PriceSources = ['list', 'tier', 'customer'] as const;
export type PriceSource = (typeof PriceSources)[number];
