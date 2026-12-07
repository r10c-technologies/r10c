import { createServiceProxyRoute } from '@entifix/next-shell/server';
import type { NextRequest } from 'next/server';

import { AUTH_SERVICE_URL } from './session';

/**
 * `/api/organization/*` — the operator's Organizaciones screens, proxied to
 * auth-service on this origin so the session cookie travels upstream
 * (ADR 0097). `GET` reads and `POST` runs a verb; auth-service guards each by
 * its own permission, which `super-admin` alone holds for the lifecycle.
 */
export const organizationProxyRoute = createServiceProxyRoute({
  baseUrl: AUTH_SERVICE_URL,
  pathPrefix: 'organization',
});

/** `GET /api/organization` — the list, which a catch-all segment cannot match. */
export const organizationListRoute = (request: NextRequest) =>
  organizationProxyRoute(request, { params: Promise.resolve({ path: [] }) });
