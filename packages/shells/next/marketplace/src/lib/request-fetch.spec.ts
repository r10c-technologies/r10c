import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('next/server', () => ({ connection }));

const { requestFetch } = await import('./request-fetch');

const SRC = join(__dirname, '..');

const modules = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return modules(path);
    return /\.tsx?$/.test(entry.name) &&
      !/\.(spec|stories)\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestFetch (#827)', () => {
  it('reaches request time before it reads, and never caches', async () => {
    const order: string[] = [];
    connection.mockImplementation(async () => {
      order.push('connection');
    });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      order.push(`fetch ${url} ${String(init.cache)}`);
      return Promise.resolve(new Response('ok'));
    });

    await requestFetch('http://a/b', { method: 'POST' });

    expect(order).toEqual(['connection', 'fetch http://a/b no-store']);
  });

  it('is the only render-time module that writes an uncached fetch', () => {
    const offenders = modules(SRC)
      .filter(path => !path.endsWith('request-fetch.ts'))
      .filter(path => {
        const source = readFileSync(path, 'utf8');
        return (
          source.includes("cache: 'no-store'") &&
          !/^\s*'use server';/m.test(source.split('\n').slice(0, 3).join('\n'))
        );
      })
      .map(path => relative(SRC, path));

    expect(offenders).toEqual([]);
  });
});
