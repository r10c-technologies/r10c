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

const { roleListRoute, roleProxyRoute, staffListRoute, membershipProxyRoute } =
  await import('./access-proxy.js');

describe('the role and membership proxies (ADR 0098)', () => {
  it('forwards a record under its collection on auth-service', async () => {
    const at = (path: string[]) => ({ params: Promise.resolve({ path }) });
    expect(await roleProxyRoute({} as NextRequest, at(['r-1']))).toMatchObject({
      pathPrefix: 'role',
      path: ['r-1'],
    });
    expect(
      await membershipProxyRoute({} as NextRequest, at(['m-1', 'assign-roles'])),
    ).toMatchObject({ pathPrefix: 'membership', path: ['m-1', 'assign-roles'] });
  });

  it('forwards the bare lists, which a catch-all segment cannot match', async () => {
    expect(await roleListRoute({} as NextRequest)).toMatchObject({
      pathPrefix: 'role',
      path: [],
    });
    expect(await staffListRoute({} as NextRequest)).toMatchObject({
      pathPrefix: 'membership',
      path: [],
    });
  });
});
