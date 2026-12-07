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

const { organizationListRoute, organizationProxyRoute } =
  await import('./organization-proxy.js');

describe('the organization proxy', () => {
  it('forwards under auth-service’s organization collection', async () => {
    expect(
      await organizationProxyRoute({} as NextRequest, {
        params: Promise.resolve({ path: ['org-1', 'suspend'] }),
      }),
    ).toMatchObject({ pathPrefix: 'organization', path: ['org-1', 'suspend'] });
  });

  it('forwards the bare list, which a catch-all segment cannot match', async () => {
    expect(await organizationListRoute({} as NextRequest)).toMatchObject({
      pathPrefix: 'organization',
      path: [],
    });
  });
});
