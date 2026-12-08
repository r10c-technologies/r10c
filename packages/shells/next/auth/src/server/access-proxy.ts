import { createServiceProxyRoute } from '@entifix/next-shell/server';
import type { NextRequest } from 'next/server';

import { AUTH_SERVICE_URL } from './session';

/**
 * `/api/role/*` — a shop's own roles, proxied to auth-service on this origin
 * so the session cookie travels upstream (ADR 0098): read, saved, deleted,
 * and `set-permissions`.
 */
export const roleProxyRoute = createServiceProxyRoute({
  baseUrl: AUTH_SERVICE_URL,
  pathPrefix: 'role',
});

/** `GET|POST /api/role` — the list and a new role. */
export const roleListRoute = (request: NextRequest) =>
  roleProxyRoute(request, { params: Promise.resolve({ path: [] }) });

/** `/api/membership/*` — the shop's staff, and `assign-roles` (ADR 0098). */
export const membershipProxyRoute = createServiceProxyRoute({
  baseUrl: AUTH_SERVICE_URL,
  pathPrefix: 'membership',
});

/** `GET /api/membership` — the list. */
export const staffListRoute = (request: NextRequest) =>
  membershipProxyRoute(request, { params: Promise.resolve({ path: [] }) });
