/**
 * The order-management port's contract suite and its in-memory double
 * ([ADR 0063](../../../../../docs/adr/0063-a-cell-reaches-full-coverage-through-fakes-and-contract-suites.md)).
 * Spec-only: it imports `vitest`.
 */
export * from './fiscal-facts';
export * from './in-memory-product-order-store';
export * from './in-memory-product-rating-store';
export * from './in-memory-return-request-store';
export * from './product-order-store.contract';
export * from './product-rating-store.contract';
export * from './recording-buyer-notifier';
export * from './return-request-store.contract';
