/**
 * Same-origin proxy for an organization's reads and verbs on auth-service
 * (ADR 0097): `$metadata`, a record, its modules and the lifecycle verbs.
 * `GET` and `POST` only — nothing saves or deletes an organization.
 */
export {
  organizationProxyRoute as GET,
  organizationProxyRoute as POST,
} from '@r10c/shells-next-auth/server';
