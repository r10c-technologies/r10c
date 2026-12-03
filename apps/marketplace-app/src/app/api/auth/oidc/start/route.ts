/**
 * `GET /api/auth/oidc/start` — a buyer leaves for the hosted login (ADR 0093).
 * The shop's own handler: the audience is fixed here, never read from the
 * request, and auth-service stores it with the state.
 */
export { shopOidcStartRoute as GET } from '@r10c/shells-next-auth/server';
