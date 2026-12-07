import { Metric } from 'effect';

/**
 * Stock items whose counters disagree with their own ledger on two
 * reconciliation passes running (ADR 0010). Zero is the only healthy value:
 * any other number is a write that moved a counter without its ledger, or the
 * ledger without the counter. Reported to Prometheus as
 * `stock_counter_drift_ratio`, a dimensionless gauge.
 */
export const stockCounterDrift = Metric.gauge('stock_counter_drift', {
  description:
    'Stock items whose counters disagree with their ledger on two passes running.',
});
