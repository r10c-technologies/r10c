import type { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@entifix/next-shell/server', () => ({
  createServiceProxyRoute:
    (options: { baseUrl: string; pathPrefix: string }) =>
    async (
      _request: NextRequest,
      context: { params: Promise<{ path: string[] }> },
    ) => ({ ...options, path: (await context.params).path }),
}));

const { crossingListRoute, crossingProxyRoute } =
  await import('./crossing-proxy.js');

describe('the crossing proxy', () => {
  it('forwards under auth-service’s crossing collection', async () => {
    expect(
      await crossingProxyRoute({} as NextRequest, {
        params: Promise.resolve({ path: ['c-1'] }),
      }),
    ).toMatchObject({ pathPrefix: 'crossing', path: ['c-1'] });
  });

  it('forwards the bare list, which a catch-all segment cannot match', async () => {
    expect(await crossingListRoute({} as NextRequest)).toMatchObject({
      pathPrefix: 'crossing',
      path: [],
    });
  });
});
