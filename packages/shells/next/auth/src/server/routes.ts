import { LOCALE_COOKIE } from '@entifix/core';
import {
  applyDeviceCookie,
  readDeviceContext,
} from '@entifix/next-shell/server';
import type { SignInAudience } from '@r10c/business-ts-authn';
import { type NextRequest, NextResponse } from 'next/server';

import { authorizationHeader } from './principal';
import { redirectWithin, safeRedirect, shopLanding } from './redirect';
import {
  AUTH_SERVICE_URL,
  type AuthResult,
  clearSessionCookies,
  readSessionId,
  setSessionCookies,
} from './session';

/**
 * The auth domain's route handlers, as values a host mounts.
 *
 * They live here rather than in the app because the surface is the domain's,
 * not the host's: whichever app carries the browser-facing edge must serve
 * exactly these, and a second host would otherwise copy them. Nothing varies per
 * host — `AUTH_SERVICE_URL` is environment, not composition — so they are ready
 * handlers rather than factories; `createConfigRoute` stays a factory in
 * `@entifix/next-shell` because its `service` name genuinely differs per app.
 *
 * They are exported from `/server` and never from the package's main entry:
 * anything a route handler runs must not be reachable through the client
 * surface, or Next stamps it as a client reference.
 */

/**
 * auth-service's answer, passed through as it came — body, status and content
 * type — so a refusal reaches the browser as the problem body it was, not
 * re-wrapped as plain JSON with its media type lost.
 */
const forward = async (res: Response) =>
  new NextResponse(await res.text(), {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
    },
  });

/**
 * `GET /api/auth/oidc/start` — leave for the hosted login page.
 *
 * A redirect rather than JSON, so a signed-out visitor can be sent here by an
 * ordinary link or by the proxy without any client code running first.
 * auth-service mints the PKCE pair and the `state`; this handler only carries
 * the browser.
 *
 * `redirect` rides along so the visitor lands back where they were refused. It
 * is stored server-side with the pending authorization rather than kept in a
 * query string across the round trip, which is what stops it being rewritten
 * between the two legs — the callback validates it against the allowlist again
 * regardless, because a value that made a round trip through a third party is
 * not ours until it has been checked.
 *
 * The locale rides along for the same reason it is a URL prefix everywhere else:
 * the hosted login is the one screen in the fleet the i18n gate cannot reach, so
 * without `ui_locales` a visitor reading Spanish is handed an English sign-in
 * page and back. It is read from the cookie rather than from `getRequestLocale`
 * because the proxy skips `/api` wholesale, so no locale header reaches
 * here — and it is forwarded raw, since auth-service is what checks it against
 * the fleet's list before it can reach a redirect URL.
 */
const oidcStartFor = (audience: SignInAudience) =>
  async function oidcStartRoute(request: NextRequest) {
    const redirect = request.nextUrl.searchParams.get('redirect') ?? undefined;
    const uiLocale = request.cookies.get(LOCALE_COOKIE)?.value;

    // `.catch`, not just an `!ok` check: a service that is down makes `fetch`
    // *throw*, and an uncaught throw here is a 500 on the one page a signed-out
    // visitor sees. An unreachable auth-service has to look like "we could not
    // reach the provider", not like a broken button.
    const res = await fetch(`${AUTH_SERVICE_URL}/api/auth/oidc/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ audience, redirect, uiLocale }),
      cache: 'no-store',
    }).catch(() => undefined);

    if (res?.ok !== true) {
      const failed = new URL('/', request.nextUrl.origin);
      failed.searchParams.set('error', 'providerUnavailable');
      return redirectWithin(failed, request.nextUrl.origin);
    }

    const { authorizationUrl } = await res.json();
    return NextResponse.redirect(authorizationUrl);
  };

/**
 * `GET /api/auth/callback` — where Zitadel sends the browser back.
 *
 * This is the registered redirect URI, and it is an **app** route rather than a
 * service one because cookies belong to this origin: auth-service answers JSON
 * and has never known what a cookie is. The handler forwards the code and state,
 * turns the result into httpOnly cookies, and sends the visitor on.
 *
 * The device context is parsed here for the same reason — this is the
 * browser-facing edge, so `next/server`'s `userAgent()` lives on this side and
 * auth-service receives a plain struct.
 */
const oidcCallbackFor = (audience: SignInAudience) =>
  async function oidcCallbackRoute(request: NextRequest) {
    const params = request.nextUrl.searchParams;
    const origin = request.nextUrl.origin;
    const code = params.get('code');
    const state = params.get('state');

    // The provider refused, or the visitor cancelled. Both come back here as an
    // `error` parameter, and neither is an exception — it is a person choosing not
    // to sign in.
    const providerError = params.get('error');
    if (providerError !== null || code === null || state === null) {
      const failed = new URL('/', origin);
      failed.searchParams.set('error', providerError ?? 'invalidRequest');
      return redirectWithin(failed, origin);
    }

    const { device, issued } = readDeviceContext(request);

    // `.catch` for the same reason as in the start route: a service that is down
    // makes `fetch` throw, and a 500 here would strand a visitor mid-sign-in with
    // no way back to the page that could explain it.
    const res = await fetch(`${AUTH_SERVICE_URL}/api/auth/oidc/callback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, state, device }),
      cache: 'no-store',
    }).catch(() => undefined);

    if (res === undefined) {
      const failed = new URL('/', origin);
      failed.searchParams.set('error', 'providerUnavailable');
      return redirectWithin(failed, origin);
    }

    const data = await res.json();

    if (!res.ok) {
      const failed = new URL('/', origin);
      failed.searchParams.set('error', data.code ?? 'unexpected');
      return redirectWithin(failed, origin);
    }

    await setSessionCookies(data);

    // Re-validated even though this app is what stored it: it crossed a third
    // party's redirect in between, and a sign-in that forwards anywhere it is
    // told is an open redirect wearing our domain's credibility. An absent or
    // rejected value falls back to `DEFAULT_REDIRECT` inside the helper.
    // A shop sign-in lands on the shop alone: anything that does not resolve to
    // its own origin — absent, rejected, or another fleet origin such as the
    // back office's default — is its own front page, since the back office is
    // no place to drop a buyer.
    const landing =
      audience === 'shop'
        ? shopLanding(data.redirect, origin)
        : safeRedirect(data.redirect, origin);
    const response = redirectWithin(landing, origin);
    return issued ? applyDeviceCookie(response, device.deviceId) : response;
  };

/**
 * `POST /api/auth/logout` — revoke the session at auth-service (so every service
 * sees it gone), clear the cookies, and hand back where to go so the
 * **provider's** session ends too.
 *
 * That last part is not decoration. Clearing our cookies alone leaves someone
 * "signed out" who is one click from being signed straight back in with no
 * prompt, because Zitadel still considers them authenticated — which on a
 * shared machine is the whole failure this endpoint exists to prevent. The
 * browser must perform that navigation itself, so the URL is returned rather
 * than followed here.
 *
 * Best-effort on the revoke: the cookies are cleared regardless, so a provider
 * or service outage never leaves a browser holding a session it cannot end.
 */
const logoutFor = (audience: SignInAudience) =>
  async function logoutRoute() {
    const sessionId = await readSessionId();
    let endSessionUrl: string | undefined;

    if (sessionId !== undefined) {
      const res = await fetch(`${AUTH_SERVICE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, audience }),
        cache: 'no-store',
      }).catch(() => undefined);

      if (res?.ok === true) {
        endSessionUrl = (await res.json()).endSessionUrl;
      }
    }

    await clearSessionCookies();
    return NextResponse.json({ ok: true, endSessionUrl });
  };

/**
 * The three routes a sign-in passes through, for one audience (ADR 0093).
 *
 * The audience is the host's, fixed where it mounts them — never read from the
 * request — and auth-service stores it with the state, so a callback cannot
 * turn an office sign-in into a buyer session or the other way round.
 */
export const signInRoutesFor = (audience: SignInAudience) => ({
  oidcStartRoute: oidcStartFor(audience),
  oidcCallbackRoute: oidcCallbackFor(audience),
  logoutRoute: logoutFor(audience),
});

/** The back office's: it signs staff in. */
export const { oidcStartRoute, oidcCallbackRoute, logoutRoute } =
  signInRoutesFor('office');

/** The storefront's: it signs buyers in. */
export const {
  oidcStartRoute: shopOidcStartRoute,
  oidcCallbackRoute: shopOidcCallbackRoute,
  logoutRoute: shopLogoutRoute,
} = signInRoutesFor('shop');

/**
 * `GET /api/auth/sessions` — proxy the caller's session list.
 *
 * Same-origin from the browser's point of view, with the httpOnly access cookie
 * turned into a bearer header here. The browser never handles the token, and
 * there is no CORS hop.
 */
export async function sessionListRoute() {
  const res = await fetch(`${AUTH_SERVICE_URL}/api/auth/sessions`, {
    headers: await authorizationHeader(),
    cache: 'no-store',
  });
  return forward(res);
}

/** `POST /api/auth/sessions` — end every session but the caller's own. */
export async function revokeOtherSessionsRoute() {
  // The `sign-out-others` verb, derived from its use case.
  const res = await fetch(
    `${AUTH_SERVICE_URL}/api/user-identity/sign-out-others`,
    {
      method: 'POST',
      headers: {
        ...(await authorizationHeader()),
        'content-type': 'application/json',
      },
      body: '{}',
      cache: 'no-store',
    },
  );
  return forward(res);
}

/**
 * `POST /api/user-device/:id/sign-out-session` — end one of the caller's
 * sessions, by the `sign-out-session` verb (the id is the session's).
 *
 * auth-service owns the ownership check; this handler only adds the part that
 * has to happen on this origin: if you ended the session you are currently
 * using, the cookies for it are now worthless and must go, or the proxy
 * keeps waving through a browser that has no session left.
 */
export async function signOutSessionRoute(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const res = await fetch(
    `${AUTH_SERVICE_URL}/api/user-device/${encodeURIComponent(id)}/sign-out-session`,
    {
      method: 'POST',
      headers: await authorizationHeader(),
      cache: 'no-store',
    },
  );
  const answer = await forward(res);
  if (res.ok && (await answer.clone().json()).signedOut === true) {
    await clearSessionCookies();
  }
  return answer;
}

/** `GET /api/auth/memberships` — the organizations the caller may switch to. */
export async function membershipListRoute() {
  const res = await fetch(`${AUTH_SERVICE_URL}/api/auth/memberships`, {
    headers: await authorizationHeader(),
    cache: 'no-store',
  });
  return forward(res);
}

/**
 * `POST /api/auth/active-organization` — move this session to another of the
 * caller's organizations, by the `switch-organization` verb.
 *
 * The verb answers a new session and its token, the sign-in's own shape, so
 * this sets the cookies from it exactly as the callback does. The old session
 * is already revoked by then, so a refused switch keeps the cookies it had and
 * a successful one replaces them; there is no state in between.
 */
export async function switchOrganizationRoute(request: Request) {
  return moveSession(
    '/api/user-identity/switch-organization',
    JSON.stringify(await request.json()),
  );
}

/**
 * Run a verb that answers a new session in the sign-in's shape, and set the
 * cookies from it — a switch, a crossing opened or left. A refused verb
 * keeps the cookies the caller had, since the old session is revoked only
 * once the new one exists.
 */
async function moveSession(path: string, body: string) {
  const res = await fetch(`${AUTH_SERVICE_URL}${path}`, {
    method: 'POST',
    headers: {
      ...(await authorizationHeader()),
      'content-type': 'application/json',
    },
    body,
    cache: 'no-store',
  });
  if (!res.ok) return forward(res);
  await setSessionCookies((await res.json()) as AuthResult);
  return NextResponse.json({ ok: true });
}

/** The crossing verbs a browser may run (ADR 0012). */
const CROSSING_VERBS = new Set(['open', 'act', 'end']);

/**
 * `POST /api/auth/crossing/:verb` — an operator goes into one shop, read-only
 * (`open`) or to act (`act`), or leaves it (`end`) (ADR 0012). Each answers a
 * new session in the sign-in's shape, so this sets the cookies from it exactly
 * as a switch does; a refused verb keeps the cookies the caller had.
 */
export async function crossingRoute(
  request: Request,
  { params }: { params: Promise<{ verb: string }> },
) {
  const { verb } = await params;
  if (!CROSSING_VERBS.has(verb)) {
    return new NextResponse(null, { status: 404 });
  }
  return moveSession(
    `/api/crossing/${verb}`,
    verb === 'end' ? '{}' : JSON.stringify(await request.json()),
  );
}

/**
 * Proxy the user collection through this app's own origin, forwarding the
 * httpOnly access cookie as a bearer token. Same reason the credential routes
 * do it: the browser never holds the token, and no cross-origin request means
 * no CORS. auth-service still applies the permission guard, so a 403 here is the
 * real decision, not a courtesy.
 */
export async function userListRoute(request: Request) {
  const query = new URL(request.url).search;
  const res = await fetch(`${AUTH_SERVICE_URL}/api/user-identity${query}`, {
    headers: await authorizationHeader(),
    cache: 'no-store',
  });
  return forward(res);
}

/** Create a user. The role, if any, is vetted against the caller's tier upstream. */
export async function createUserRoute(request: Request) {
  const res = await fetch(`${AUTH_SERVICE_URL}/api/user-identity`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(await authorizationHeader()),
    },
    body: JSON.stringify(await request.json()),
    cache: 'no-store',
  });
  return forward(res);
}

/**
 * Proxy the entity's `$metadata` document, **preserving its caching headers**.
 *
 * Every other proxy here rebuilds the response as `NextResponse.json(body,
 * { status })`, which drops `ETag`, `Cache-Control` and `Vary` and forwards no
 * `If-None-Match`. That is harmless for a list, and inert for this one: the
 * conditional-request half of the endpoint would never fire, so the browser
 * would refetch the whole document on every mount. So this route forwards the
 * validator in both directions and returns a bodyless `304` when the service
 * says nothing changed.
 *
 * `Vary` matters as much as the ETag: the document is computed per principal,
 * and passing it through is what stops any cache in between treating one
 * caller's affordances as another's.
 */
const metadataRoute = (entityKey: string) => async (request: Request) => {
  const ifNoneMatch = request.headers.get('if-none-match');
  const res = await fetch(`${AUTH_SERVICE_URL}/api/${entityKey}/$metadata`, {
    headers: {
      ...(await authorizationHeader()),
      ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}),
    },
    cache: 'no-store',
  });

  const headers = new Headers();
  for (const name of ['etag', 'cache-control', 'vary']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }

  // A `304` carries no body by definition, and `NextResponse.json(null)` would
  // give it one.
  if (res.status === 304) {
    return new NextResponse(null, { status: 304, headers });
  }

  headers.set('content-type', 'application/json');
  return new NextResponse(await res.text(), { status: res.status, headers });
};

/** `GET /api/user-identity/$metadata`: what the caller may do with a user. */
export const userMetadataRoute = metadataRoute('user-identity');

/**
 * `GET /api/user-device/$metadata`: the sessions screen reads the
 * `sign-out-session` verb from it.
 */
export const userDeviceMetadataRoute = metadataRoute('user-device');

type IdParams = { params: Promise<{ id: string }> };

/** Read one user, forwarding the access cookie as a bearer token. */
export async function userByIdRoute(_request: Request, { params }: IdParams) {
  const { id } = await params;
  const res = await fetch(`${AUTH_SERVICE_URL}/api/user-identity/${id}`, {
    headers: await authorizationHeader(),
    cache: 'no-store',
  });
  return forward(res);
}

/**
 * Change a user's role or status. auth-service revokes that user's sessions on
 * success, so the change takes effect immediately rather than when their
 * current access token expires.
 */
export async function patchUserRoute(request: Request, { params }: IdParams) {
  const { id } = await params;
  // The `update-aspects` verb, derived from its use case.
  const res = await fetch(
    `${AUTH_SERVICE_URL}/api/user-identity/${encodeURIComponent(id)}/update-aspects`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(await authorizationHeader()),
      },
      body: JSON.stringify(await request.json()),
      cache: 'no-store',
    },
  );
  return forward(res);
}

/**
 * Administrative session control, proxied same-origin.
 *
 * The permission checks live on auth-service — `authn:user-device:read` to
 * list, the `revoke-sessions` verb's own permission to end them.
 * These handlers only forward the caller's verified token — they decide nothing,
 * and a caller without the grant gets a 403 from the service, not from here.
 */
const userSessionsUpstream = (id: string) =>
  `${AUTH_SERVICE_URL}/api/user-identity/${encodeURIComponent(id)}/sessions`;

export async function userSessionListRoute(
  _request: Request,
  { params }: IdParams,
) {
  const { id } = await params;
  const res = await fetch(userSessionsUpstream(id), {
    headers: await authorizationHeader(),
    cache: 'no-store',
  });
  return forward(res);
}

export async function revokeUserSessionsRoute(
  _request: Request,
  { params }: IdParams,
) {
  const { id } = await params;
  // The `revoke-sessions` verb, derived from its use case.
  const res = await fetch(
    `${AUTH_SERVICE_URL}/api/user-identity/${encodeURIComponent(id)}/revoke-sessions`,
    {
      method: 'POST',
      headers: {
        ...(await authorizationHeader()),
        'content-type': 'application/json',
      },
      body: '{}',
      cache: 'no-store',
    },
  );
  return forward(res);
}
