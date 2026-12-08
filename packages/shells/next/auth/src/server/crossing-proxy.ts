import { createServiceProxyRoute } from '@entifix/next-shell/server';
import type { NextRequest } from 'next/server';

import { AUTH_SERVICE_URL } from './session';

/**
 * `GET /api/crossing/*` — the record of every crossing, proxied to
 * auth-service on this origin so the session cookie travels upstream
 * (ADR 0012). Reads only: a crossing is opened and ended through
 * `/api/auth/crossing/:verb`, which sets the new session's cookies.
 */
export const crossingProxyRoute = createServiceProxyRoute({
  baseUrl: AUTH_SERVICE_URL,
  pathPrefix: 'crossing',
});

/** `GET /api/crossing` — the list, which a catch-all segment cannot match. */
export const crossingListRoute = (request: NextRequest) =>
  crossingProxyRoute(request, { params: Promise.resolve({ path: [] }) });
