/**
 * The storefront's first-load budget, checked against a production build
 * (#566). Usage: `check.ts <appDir>`; reads `<appDir>/.next` and
 * `<appDir>/bundle-budget.json`, prints each route, exits 1 on any problem.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  type BundleBudget,
  measure,
  problems,
  type RouteBundleStats,
} from './budget.ts';

const appDir = process.argv[2];
if (appDir === undefined) {
  console.error('usage: check.ts <appDir>');
  process.exit(2);
}

const statsFile = join(appDir, '.next', 'diagnostics', 'route-bundle-stats.json');
if (!existsSync(statsFile)) {
  console.error(
    `${statsFile} is missing. Build the app first; if Next stopped writing ` +
      'it, teach this gate the manifest that replaced it.',
  );
  process.exit(1);
}

const stats = JSON.parse(readFileSync(statsFile, 'utf8')) as RouteBundleStats[];
const budget = JSON.parse(
  readFileSync(join(appDir, 'bundle-budget.json'), 'utf8'),
) as BundleBudget;

const measured = measure(stats, chunkPath => readFileSync(join(appDir, chunkPath)));
for (const { route, gzipKb, effect } of measured)
  console.log(
    `${route.padEnd(40)} ${String(gzipKb).padStart(7)} KB gzip${effect ? '  effect' : ''}`,
  );

const found = problems(measured, budget);
for (const problem of found) console.error(`✗ ${problem}`);
process.exit(found.length > 0 ? 1 : 0);
