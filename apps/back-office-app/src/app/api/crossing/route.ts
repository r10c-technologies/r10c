/**
 * `GET /api/crossing` — the crossings the caller may read, proxied to
 * auth-service. The list has no path segment, which the catch-all cannot match.
 */
export { crossingListRoute as GET } from '@r10c/shells-next-auth/server';
