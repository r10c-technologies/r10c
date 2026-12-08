/**
 * `GET|POST /api/role` — the shop's roles and a new one, proxied to
 * auth-service (ADR 0098). The list has no path segment, which the sibling
 * catch-all cannot match.
 */
export {
  roleListRoute as GET,
  roleListRoute as POST,
} from '@r10c/shells-next-auth/server';
