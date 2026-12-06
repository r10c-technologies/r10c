import { gzipSync } from 'node:zlib';

/**
 * One route's first load as Next records it in
 * `.next/diagnostics/route-bundle-stats.json`.
 */
export interface RouteBundleStats {
  readonly route: string;
  readonly firstLoadChunkPaths: readonly string[];
}

/** What a route may ship: gzipped kilobytes, and whether `effect` is allowed. */
export interface RouteBudget {
  readonly gzipKb: number;
  readonly effect: boolean;
}

export interface BundleBudget {
  readonly routes: Readonly<Record<string, RouteBudget>>;
}

/** What the gate measured for one route. */
export interface RouteMeasure {
  readonly route: string;
  readonly gzipKb: number;
  readonly effect: boolean;
}

/**
 * `effect` keeps its type ids as `~effect/<Module>` strings through
 * minification, so a chunk that carries any of its modules carries one.
 */
export const EFFECT_MARKER = '~effect/';

const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;

/**
 * Each route's gzipped first load and whether it ships `effect`. A chunk is
 * read and compressed once, however many routes share it.
 */
export const measure = (
  stats: readonly RouteBundleStats[],
  read: (chunkPath: string) => Buffer,
): RouteMeasure[] => {
  const chunks = new Map<string, { gzip: number; effect: boolean }>();
  const chunk = (path: string) => {
    let seen = chunks.get(path);
    if (seen === undefined) {
      const bytes = read(path);
      seen = {
        gzip: gzipSync(bytes, { level: 9 }).byteLength,
        effect: bytes.includes(EFFECT_MARKER),
      };
      chunks.set(path, seen);
    }
    return seen;
  };
  return stats.map(({ route, firstLoadChunkPaths }) => {
    const read = [...new Set(firstLoadChunkPaths)].map(chunk);
    return {
      route,
      gzipKb: kb(read.reduce((sum, { gzip }) => sum + gzip, 0)),
      effect: read.some(({ effect }) => effect),
    };
  });
};

/**
 * Every way the measured build breaks its budget. Drift in either direction
 * is a problem: a route nobody budgeted ships unchecked, and a budget for a
 * route that is gone checks nothing.
 */
export const problems = (
  measured: readonly RouteMeasure[],
  budget: BundleBudget,
): string[] => {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const { route, gzipKb, effect } of measured) {
    seen.add(route);
    const allowed = budget.routes[route];
    if (allowed === undefined) {
      found.push(`${route}: no budget (${gzipKb} KB gzip measured) — add one`);
      continue;
    }
    if (gzipKb > allowed.gzipKb)
      found.push(
        `${route}: ${gzipKb} KB gzip, over its ${allowed.gzipKb} KB budget`,
      );
    if (effect && !allowed.effect)
      found.push(
        `${route}: ships effect, and its budget says it must not — ` +
          'find the client import that reaches it (entifix ADR 0038)',
      );
  }
  for (const route of Object.keys(budget.routes))
    if (!seen.has(route))
      found.push(`${route}: budgeted, but the build has no such route`);
  return found;
};
