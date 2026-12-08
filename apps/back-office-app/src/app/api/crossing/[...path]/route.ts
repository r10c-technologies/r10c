/**
 * Same-origin proxy for the crossings' reads on auth-service (ADR 0012):
 * `$metadata` and a record. `GET` only — a crossing is opened and ended
 * through `/api/auth/crossing/:verb`, which sets the session's cookies.
 */
export { crossingProxyRoute as GET } from '@r10c/shells-next-auth/server';
