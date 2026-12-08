/**
 * Same-origin proxy for one role on auth-service (ADR 0098): `$metadata`, a
 * record, its save and delete, and `set-permissions`.
 */
export {
  roleProxyRoute as DELETE,
  roleProxyRoute as GET,
  roleProxyRoute as POST,
  roleProxyRoute as PUT,
} from '@r10c/shells-next-auth/server';
