import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { EFFECT_MARKER, measure, problems } from './budget.ts';

const CHUNKS: Record<string, Buffer> = {
  'a.js': Buffer.from('const a = 1;'.repeat(200)),
  'b.js': Buffer.from(`const s = "${EFFECT_MARKER}Schema";`),
};
const read = (path: string) => {
  const bytes = CHUNKS[path];
  if (bytes === undefined) throw new Error(path);
  return bytes;
};
const gz = (path: string) =>
  gzipSync(read(path), { level: 9 }).byteLength / 1024;

describe('measure', () => {
  it('sums each route’s gzipped chunks once and finds effect', () => {
    const [home, status] = measure(
      [
        { route: '/home', firstLoadChunkPaths: ['a.js', 'a.js'] },
        { route: '/status', firstLoadChunkPaths: ['a.js', 'b.js'] },
      ],
      read,
    );
    expect(home).toEqual({
      route: '/home',
      gzipKb: Math.round(gz('a.js') * 10) / 10,
      effect: false,
    });
    expect(status?.effect).toBe(true);
    expect(status?.gzipKb).toBe(
      Math.round((gz('a.js') * 1024 + gz('b.js') * 1024) / 102.4) / 10,
    );
  });

  it('reads a chunk shared by routes once', () => {
    const reads: string[] = [];
    measure(
      [
        { route: '/x', firstLoadChunkPaths: ['a.js'] },
        { route: '/y', firstLoadChunkPaths: ['a.js'] },
      ],
      path => (reads.push(path), read(path)),
    );
    expect(reads).toEqual(['a.js']);
  });
});

describe('problems', () => {
  const budget = {
    routes: {
      '/home': { gzipKb: 10, effect: false },
      '/status': { gzipKb: 10, effect: true },
    },
  };

  it('passes a build inside its budget', () => {
    expect(
      problems(
        [
          { route: '/home', gzipKb: 9, effect: false },
          { route: '/status', gzipKb: 9, effect: true },
        ],
        budget,
      ),
    ).toEqual([]);
  });

  it('fails a route over budget, effect where it is refused, and drift both ways', () => {
    expect(
      problems(
        [
          { route: '/home', gzipKb: 11, effect: true },
          { route: '/new', gzipKb: 1, effect: false },
        ],
        budget,
      ),
    ).toEqual([
      '/home: 11 KB gzip, over its 10 KB budget',
      '/home: ships effect, and its budget says it must not — find the client import that reaches it (entifix ADR 0038)',
      '/new: no budget (1 KB gzip measured) — add one',
      '/status: budgeted, but the build has no such route',
    ]);
  });
});
