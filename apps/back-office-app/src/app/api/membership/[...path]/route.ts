/**
 * Same-origin proxy for one member of staff (ADR 0098): `$metadata`, the
 * record, and `assign-roles`. `GET` and `POST` only — a membership is written
 * by an invitation, never saved.
 */
export {
  membershipProxyRoute as GET,
  membershipProxyRoute as POST,
} from '@r10c/shells-next-auth/server';
