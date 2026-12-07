/**
 * The `stock` slice's shell: its routes, and the composition that binds its
 * ledger to the fleet — per-organization store, crossing token and the
 * reservation reaper. stock-service only mounts it, handing in its seed
 * (ADR 0064).
 */
export {
  makeAppLayer,
  stockComposition,
  type StockShellOptions,
} from './app-layer.js';
export { endpoints, policy } from './endpoints.js';
export { stockCounterDrift } from './reconciliation-metrics.js';
export {
  reconcileStock,
  startReconciliationSweep,
} from './reconciliation-sweep.js';
export {
  startReservationSweep,
  sweepExpiredHolds,
} from './reservation-sweep.js';
