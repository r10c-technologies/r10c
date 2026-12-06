import { MODULES } from '@r10c/business-ts-authz-grants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const principal = vi.hoisted(() => ({
  current: { organizationId: 'org-1' } as { organizationId?: string } | null,
}));

vi.mock('./principal', () => ({
  loadPrincipal: async () => principal.current,
  authorizationHeader: async () => ({ authorization: 'Bearer t' }),
}));
vi.mock('./session', () => ({ AUTH_SERVICE_URL: 'http://auth' }));

const { moduleRows, ModulesPage, probeReady, readEntitledDomains } =
  await import('./modules-page');

const ORIGINS = Object.fromEntries(
  MODULES.map(module => [module.deployment, `http://${module.deployment}`]),
);

let calls: string[] = [];
const stubFetch = (respond: (url: string) => Promise<Response>) =>
  vi.stubGlobal('fetch', (url: string) => {
    calls.push(url);
    return respond(url);
  });

beforeEach(() => {
  calls = [];
  principal.current = { organizationId: 'org-1' };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('moduleRows (ADR 0096)', () => {
  it('says which modules are working, not answering, and not subscribed', async () => {
    const rows = await moduleRows(
      ['stock-management', 'order-management', 'sales-management'],
      Object.fromEntries(
        Object.entries(ORIGINS).filter(([name]) => name !== 'sales-service'),
      ),
      url =>
        url.startsWith('http://order-service')
          ? Promise.reject(new Error('refused'))
          : Promise.resolve(true),
    );

    expect(rows.map(row => row.domain)).toEqual(
      MODULES.map(module => module.domain),
    );
    expect(
      Object.fromEntries(rows.map(row => [row.domain, row.status])),
    ).toEqual({
      'product-configuration-management': 'not-provisioned',
      'stock-management': 'ready',
      'order-management': 'unreachable',
      'sales-management': 'unreachable',
      'shipping-order-management': 'not-provisioned',
      'settlement-management': 'not-provisioned',
    });
  });

  it('probes each provisioned module’s readiness and nothing else', async () => {
    const probed: string[] = [];
    await moduleRows(['stock-management'], ORIGINS, url => {
      probed.push(url);
      return Promise.resolve(false);
    });

    expect(probed).toEqual(['http://stock-service/api/health/ready']);
  });
});

describe('probeReady', () => {
  it('is true only for an answer in the 2xx range', async () => {
    stubFetch(url =>
      Promise.resolve(
        new Response('', { status: url.endsWith('up') ? 200 : 503 }),
      ),
    );

    expect([
      await probeReady('http://a/up'),
      await probeReady('http://a/down'),
    ]).toEqual([true, false]);
  });
});

describe('readEntitledDomains', () => {
  it('reads the active organization’s modules from auth-service', async () => {
    stubFetch(() =>
      Promise.resolve(
        new Response(JSON.stringify({ domains: ['stock-management', 3] })),
      ),
    );

    expect(await readEntitledDomains()).toEqual(['stock-management']);
    expect(calls).toEqual(['http://auth/api/entitlement']);
  });

  it('is a failed read without an organization, on a refusal, or unreachable', async () => {
    principal.current = null;
    expect(await readEntitledDomains()).toBeUndefined();

    principal.current = { organizationId: 'org-1' };
    stubFetch(() => Promise.resolve(new Response('', { status: 403 })));
    expect(await readEntitledDomains()).toBeUndefined();

    stubFetch(() => Promise.reject(new Error('down')));
    expect(await readEntitledDomains()).toBeUndefined();
  });

  it('reads a body that is not the list as a failed read, never as no modules', async () => {
    stubFetch(() => Promise.resolve(new Response('not json')));
    expect(await readEntitledDomains()).toBeUndefined();

    stubFetch(() => Promise.resolve(new Response(JSON.stringify({}))));
    expect(await readEntitledDomains()).toBeUndefined();
  });
});

describe('ModulesPage', () => {
  it('hands the view its rows, or nothing for a failed read', async () => {
    stubFetch(url =>
      Promise.resolve(
        url.includes('/entitlement')
          ? new Response(JSON.stringify({ domains: ['stock-management'] }))
          : new Response(''),
      ),
    );
    const page = await ModulesPage({ origins: ORIGINS });
    expect((page.props as { rows: unknown[] }).rows).toHaveLength(
      MODULES.length,
    );

    principal.current = null;
    const failed = await ModulesPage({ origins: ORIGINS });
    expect((failed.props as { rows: unknown }).rows).toBeUndefined();
  });
});
