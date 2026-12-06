import { describe, expect, it, vi } from 'vitest';

import {
  allowedRedirectOrigins,
  locationWithin,
  redirectWithin,
  safeRedirect,
  shopLanding,
} from './redirect';

/** This host, which is also `DEFAULT_REDIRECT`'s default now. */
const SELF = 'http://localhost:3001';
const ADMIN = SELF;

describe('safeRedirect', () => {
  it('falls back when nothing was asked for', () => {
    expect(safeRedirect(undefined, SELF)).toBe(ADMIN);
    expect(safeRedirect(null, SELF)).toBe(ADMIN);
    expect(safeRedirect('', SELF)).toBe(ADMIN);
  });

  it('resolves a relative path against this app', () => {
    // The host's own proxy writes bare paths pointing at its own routes.
    expect(safeRedirect('/account', SELF)).toBe(`${SELF}/account`);
  });

  it('allows an absolute url on a published origin', () => {
    expect(safeRedirect(`${ADMIN}/catalog/product`, SELF)).toBe(
      `${ADMIN}/catalog/product`,
    );
  });

  it('refuses an origin nobody published', () => {
    // The open redirect this exists to stop: sign in for real, then get
    // forwarded onward carrying our domain's credibility.
    expect(safeRedirect('https://evil.example/harvest', SELF)).toBe(ADMIN);
  });

  it('refuses a lookalike host', () => {
    expect(safeRedirect('http://localhost:3001.evil.example', SELF)).toBe(
      ADMIN,
    );
  });

  it('refuses a non-http scheme', () => {
    // These parse happily as URLs, which is exactly why the check is explicit.
    // eslint-disable-next-line no-script-url -- the hostile input under test
    expect(safeRedirect('javascript:alert(1)', SELF)).toBe(ADMIN);
    expect(safeRedirect('data:text/html,<script>', SELF)).toBe(ADMIN);
  });

  it('refuses a protocol-relative url pointing elsewhere', () => {
    expect(safeRedirect('//evil.example/x', SELF)).toBe(ADMIN);
  });

  it('falls back on an unparseable value', () => {
    expect(safeRedirect('http://[', SELF)).toBe(ADMIN);
  });
});

describe('allowedRedirectOrigins', () => {
  it('omits self when no origin is given', async () => {
    // The callback route always knows its own origin; the allowlist is also
    // read without one, and must not put `undefined` in the list.
    expect(allowedRedirectOrigins()).toEqual([ADMIN]);
  });

  it('includes self when one is given', () => {
    expect(allowedRedirectOrigins(SELF)).toEqual([SELF, ADMIN]);
  });

  it('adds every origin configured for the rest of the fleet', async () => {
    // `AUTH_ALLOWED_REDIRECTS` is read at module load, so the module is
    // re-imported rather than the variable reassigned — which is also the
    // honest shape, since that is exactly how a deployment sets it.
    vi.resetModules();
    vi.stubEnv(
      'AUTH_ALLOWED_REDIRECTS',
      // The last two are junk on purpose: a malformed entry must be dropped
      // rather than throw, or one typo in an env var takes sign-in down.
      'http://localhost:3000/, http://localhost:3005, not-a-url, ',
    );
    const { allowedRedirectOrigins: reloaded } = await import('./redirect');

    expect(reloaded()).toEqual([
      ADMIN,
      'http://localhost:3000',
      'http://localhost:3005',
    ]);

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

describe('shopLanding', () => {
  const SHOP = 'http://localhost:3000';

  it('lands a buyer on the shop, never on another fleet origin', () => {
    expect(shopLanding(`${SHOP}/es/account`, SHOP)).toBe(`${SHOP}/es/account`);
    expect(shopLanding('/es/account', SHOP)).toBe(`${SHOP}/es/account`);
    // The back office is an allowed origin, and still no place for a buyer.
    expect(shopLanding(SELF, SHOP)).toBe('/');
    expect(shopLanding('https://evil.example/x', SHOP)).toBe('/');
    expect(shopLanding(undefined, SHOP)).toBe('/');
  });
});

describe('locationWithin', () => {
  // Next's listener, behind the edge that owns :3000 (ADR 0072).
  const origin = 'http://localhost:3200';

  it('answers a path for a target on this app, so the browser stays on its own origin', () => {
    expect(locationWithin('/es/account?x=1#top', origin)).toBe(
      '/es/account?x=1#top',
    );
    expect(
      locationWithin(new URL('/?error=invalidState', origin), origin),
    ).toBe('/?error=invalidState');
  });

  it('keeps a target on another origin absolute', () => {
    expect(locationWithin('http://localhost:3001/es/home', origin)).toBe(
      'http://localhost:3001/es/home',
    );
  });

  it('redirects with a 307 to that location', () => {
    const response = redirectWithin('/es', origin);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/es');
  });
});
