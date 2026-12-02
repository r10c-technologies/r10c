/**
 * The `sales` slice's shell: its routes, and the composition that binds its
 * cells to the fleet — per-organization store, the coordinator a counter sale
 * starts the checkout through, and the published prices it re-prices from.
 * sales-service only mounts it, handing in its seed (ADR 0064).
 */
export {
  httpVendorNamesLayer,
  makeAppLayer,
  SALES_IDEMPOTENCY_DB,
  salesComposition,
  type SalesShellOptions,
} from './app-layer.js';
export { endpoints, policy } from './endpoints.js';
export * from './receivables-sweep.js';
