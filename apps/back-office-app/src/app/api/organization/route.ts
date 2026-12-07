/**
 * `GET /api/organization` — every shop, proxied to auth-service. The list has
 * no path segment, which the sibling catch-all cannot match.
 */
export { organizationListRoute as GET } from '@r10c/shells-next-auth/server';
