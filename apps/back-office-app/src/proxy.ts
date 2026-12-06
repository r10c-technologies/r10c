// r10c's locales, declared before anything asks about one (entifix#35).
import '@r10c/business-ts-i18n/locales';

import { ACCESS_COOKIE, localeHref } from '@entifix/core';
import {
  rememberLocale,
  resolveLocale,
  rewriteToLocale,
} from '@entifix/next-i18n';
import { type NextRequest, NextResponse } from 'next/server';

// Inlined rather than imported from the auth shell's `/server`, so this proxy,
// which runs before every matched request, never pulls in `next/headers`.

/**
 * Paths that only make sense while signed **out**. An authenticated visitor
 * landing here is sent on to the dashboard instead.
 *
 * Just the front door. Sign-up and recovery are screens at the provider, so
 * there is nothing else of ours a signed-in visitor could wander into — which
 * is why the blanket "everything needs a session" rule the admin app used is
 * simply this list's complement.
 */
const SIGNED_OUT_ONLY = ['/'];

/**
 * A `307` to a path on the origin the browser is on. `request.nextUrl.origin`
 * is Next's own `:3201` behind the edge that owns `:3001` (ADR 0072), so an
 * absolute `Location` built from it sends the browser off the edge, where the
 * push stream is not served. Relative, it resolves against the URL the browser
 * used — the auth shell's `redirectWithin`, inlined for the reason above.
 */
const redirectHere = (path: string) =>
  new NextResponse(null, { status: 307, headers: { location: path } });

const matches = (pathname: string, routes: readonly string[]): boolean =>
  routes.some(
    route =>
      pathname === route || (route !== '/' && pathname.startsWith(`${route}/`)),
  );

/**
 * Locale first, then a cookie-presence check per path class.
 *
 * Locale resolves first because there is nothing worth authorizing about a URL
 * the visitor is not going to stay on; doing it the other way round sends them
 * to sign-in and back to a URL that redirects again.
 *
 * Presence of the access cookie is the fast check, and that is all it is.
 * Two other layers do the work that matters: the back-office layout filters
 * navigation to what the caller's roles grant, and the services verify the
 * token's signature and apply `requirePermission` to every route. A forged
 * cookie earns you a page shell and a wall of 401s.
 *
 * Both apps' gates are folded together here. What used to be a cross-origin
 * bounce to auth-app on `:3002` is now a redirect to this host's own `/`, so a
 * refused visitor never leaves the origin that holds their cookies.
 */
export function proxy(request: NextRequest) {
  const locale = resolveLocale(request);
  if (locale.redirect) return locale.redirect;

  const authenticated = request.cookies.get(ACCESS_COOKIE) !== undefined;
  // The locale-stripped path — matching on `request.nextUrl.pathname` would
  // read `/es/users` and miss every branch.
  const pathname = locale.pathname;
  const signedOutOnly = matches(pathname, SIGNED_OUT_ONLY);

  if (!authenticated) {
    if (signedOutOnly) return rewriteToLocale(request, locale);

    // A path relative to this origin: sign-in is served here now, so the
    // absolute URL the admin app used to build (to disambiguate two apps'
    // `/account` routes) no longer has two apps to disambiguate.
    const response = redirectHere(
      `/${locale.locale}?${new URLSearchParams({ redirect: pathname }).toString()}`,
    );
    rememberLocale(response, locale.locale);
    return response;
  }

  // Signed in with nothing to show at the front door: go to the dashboard
  // rather than the sign-in card.
  if (signedOutOnly) {
    const response = redirectHere(localeHref(locale.locale, '/home'));
    rememberLocale(response, locale.locale);
    return response;
  }

  return rewriteToLocale(request, locale);
}

/**
 * A regex rather than a literal list: every one of these paths also exists under
 * a locale prefix, which a literal form would miss — leaving `/es/users`
 * completely ungated.
 *
 * `api` is excluded wholesale. The route handlers are not protected by this
 * cookie check in any case — they forward the caller's token and the services
 * refuse the request — and `/api/auth/callback` in particular *must* be
 * reachable without a session, since it is where a visitor arrives to get one.
 */
// `samples/` is the sample stores' own art (#676), a static file in
// `public/`: a locale redirect on it would be a broken picture.
export const config = {
  matcher: ['/((?!_next/static|_next/image|api|samples/|favicon.ico).*)'],
};
