import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./principal', () => ({
  authorizationHeader: async () => ({ authorization: 'Bearer t' }),
}));
vi.mock('./session', () => ({ AUTH_SERVICE_URL: 'http://auth' }));

const { sessionProfile } = await import('./session-profile');

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (respond: () => Promise<Response>) => {
  const fetch = vi.fn(respond);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('sessionProfile', () => {
  it('reads the caller’s name, address and shop with their session', async () => {
    const fetch = answering(async () =>
      Response.json({
        displayName: 'Alan Turing',
        email: 'alan@example.com',
        organizationName: 'Ferretería El Martillo',
      }),
    );
    expect(await sessionProfile()).toEqual({
      displayName: 'Alan Turing',
      email: 'alan@example.com',
      organizationName: 'Ferretería El Martillo',
    });
    expect(fetch).toHaveBeenCalledWith('http://auth/api/auth/profile', {
      headers: { authorization: 'Bearer t' },
      cache: 'no-store',
    });
  });

  it('keeps only the words it was given', async () => {
    answering(async () => Response.json({ displayName: ' ', email: 7 }));
    expect(await sessionProfile()).toEqual({});
  });

  it('answers an empty profile for a refusal or no answer', async () => {
    answering(async () => new Response('', { status: 401 }));
    expect(await sessionProfile()).toEqual({});
    answering(async () => {
      throw new Error('down');
    });
    expect(await sessionProfile()).toEqual({});
  });
});
