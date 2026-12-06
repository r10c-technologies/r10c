import { defineEntifixTest } from '../../vitest.shared.mjs';

/**
 * `demo:stage` (ADR 0095): the demo's moments put on a running fleet through
 * its own flows — the lab by default, a cluster with `FLEET_TARGET=cluster`.
 * Only `src/demo/*.stage.spec.ts` is collected; the live pass never is.
 */
export default defineEntifixTest({
  name: '@r10c/fleet-e2e:demo',
  root: import.meta.dirname,
  thresholds: false,
  exclude: ['**/*.live.spec.ts'],
  hookTimeout: 120_000,
  testTimeout: 600_000,
  fileParallelism: false,
});
