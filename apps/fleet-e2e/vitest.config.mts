import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { defineEntifixTest } from '../../vitest.shared.mjs';

/**
 * The live pass (#492): the whole fleet, every participant and both flow
 * runners, driven at once — races, killed processes and a stream under load.
 *
 * **Live only** — against the dev fleet, or with `FLEET_TARGET=cluster`
 * against one in a cluster (`support/profile.ts`). There is no `mock` half to this suite, because what it proves
 * is exactly what a mock cannot hold: two processes racing on one record, a
 * runner dying mid-flow, a broker's fan-out. Under the default `mock` profile
 * every spec is left uncollected and the run is empty rather than green by
 * skipping — the same selection by filename every e2e project uses.
 *
 * **One file at a time.** The specs kill and restart fleet processes, so two
 * files running together would measure each other's outages.
 */
const live = process.env['E2E_PROFILE'] === 'live';
const cluster = process.env['FLEET_TARGET'] === 'cluster';

/**
 * The files that kill and restart fleet processes by port
 * (`support/processes.ts`). Against a cluster (#704) there is no local
 * process to kill — only a port-forward — so `FLEET_TARGET=cluster` leaves them
 * out, as `mock` leaves out every live file: uncollected, never skipped green.
 * A pod's death is the platform's to prove, not this pass's.
 *
 * The list is read from the files themselves — every spec importing
 * `support/processes` — because a hand-kept list had already missed two that
 * do, which a cluster run would have failed at import.
 */
const SPECS = path.join(import.meta.dirname, 'src');
const KILLS_PROCESSES = readdirSync(SPECS, {
  recursive: true,
  encoding: 'utf8',
})
  .filter(file => file.endsWith('.live.spec.ts'))
  .filter(file =>
    readFileSync(path.join(SPECS, file), 'utf8').includes(
      "from '../support/processes'",
    ),
  )
  .map(file => path.join('src', file));

export default defineEntifixTest({
  name: '@r10c/fleet-e2e',
  root: import.meta.dirname,
  thresholds: false,
  // The demo stage (`*.stage.spec.ts`) runs on its own target, never in the
  // pass: it leaves its moments behind on purpose.
  exclude: [
    '**/*.stage.spec.ts',
    ...(!live
      ? ['**/*.live.spec.ts']
      : cluster
        ? // The edge's limits are the gateway's, which answers only its
          // public names; `infra:up`'s smoke test bursts it there instead.
          [...KILLS_PROCESSES, 'src/edge/**']
        : []),
  ],
  hookTimeout: 120_000,
  testTimeout: 300_000,
  fileParallelism: false,
});
