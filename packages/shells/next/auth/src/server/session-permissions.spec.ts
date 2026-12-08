import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./principal', () => ({
  authorizationHeader: async () => ({ authorization: 'Bearer t' }),
}));
vi.mock('./session', () => ({ AUTH_SERVICE_URL: 'http://auth' }));

const { sessionPermissions } = await import('./session-permissions');

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (respond: () => Promise<Response>) => {
  const fetch = vi.fn(respond);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('sessionPermissions (ADR 0098)', () => {
  it('reads what the caller may do from auth-service, with their session', async () => {
    const fetch = answering(async () =>
      Response.json({ permissions: ['sales-management:sales-channel:sell', 7] }),
    );
    expect(await sessionPermissions()).toEqual([
      'sales-management:sales-channel:sell',
    ]);
    expect(fetch).toHaveBeenCalledWith('http://auth/api/auth/permissions', {
      headers: { authorization: 'Bearer t' },
      cache: 'no-store',
    });
  });

  it('answers nothing for a refusal, a body with no list, or no answer', async () => {
    answering(async () => new Response('', { status: 401 }));
    expect(await sessionPermissions()).toEqual([]);
    answering(async () => Response.json({}));
    expect(await sessionPermissions()).toEqual([]);
    answering(async () => {
      throw new Error('down');
    });
    expect(await sessionPermissions()).toEqual([]);
  });
});
