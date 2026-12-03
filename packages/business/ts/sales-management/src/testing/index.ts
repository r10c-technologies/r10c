/**
 * The sales-management port's contract suite and its in-memory double
 * ([ADR 0063](../../../../../docs/adr/0063-a-cell-reaches-full-coverage-through-fakes-and-contract-suites.md)).
 * Spec-only: it imports `vitest`.
 */
export * from './buyer-links.contract';
export * from './customer-import-commands.contract';
export * from './customer-ledger.contract';
export * from './in-memory-buyer-links';
export * from './in-memory-customer-import';
export * from './in-memory-customer-ledger';
export * from './receivables-dials';
