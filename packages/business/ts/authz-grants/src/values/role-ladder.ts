import { defineRoleLadder, type RoleOf } from '@entifix/authz';

/**
 * r10c's role ladder, lowest rung first — the one place it is declared.
 *
 * entifix keeps the rule — assign at or below your own rank, and nothing
 * without a recognised role — and the host supplies the rungs
 * ([entifix ADR 0007](https://github.com/r10c-technologies/entifix/blob/v0.7.2/docs/adr/0007-the-host-supplies-the-role-ladder.md)).
 * It lives beside {@link ROLE_PERMISSIONS} because the two are one decision: a
 * rung with no grants is a role that can do nothing, and a grant keyed on a role
 * the ladder lacks is dead.
 *
 * Re-exported under the names the framework used to ship, so a caller changes
 * where it imports from and nothing else.
 */
export const ROLE_LADDER = defineRoleLadder(
  // ⚠️ **`buyer` is the lowest rung and never the default** (ADR 0093). It is
  // what a storefront sign-in holds: grants over the buyer's own records and
  // nothing a member of a vendor's staff does. A self-registration at the back
  // office still starts as `user`.
  //
  // `staff` is a shop's invited staff member (ADR 0098): self-service only,
  // so everything it may do comes from the roles its organization assigned
  // it, resolved per request. It is the rung a role can narrow; `user` is the
  // all-round staff member it always was.
  ['buyer', 'staff', 'user', 'admin', 'super-admin'] as const,
  { defaultRole: 'user' },
);

export type Role = RoleOf<typeof ROLE_LADDER>;

export const Roles = ROLE_LADDER.roles;

/** What a self-registered account starts as; never assignable by the caller. */
export const DEFAULT_ROLE = ROLE_LADDER.defaultRole;

/** What every storefront session holds, whatever the account's own role (ADR 0093). */
export const BUYER_ROLE = 'buyer' satisfies Role;

/** The rung a shop's invited staff holds: its grants are its shop roles (ADR 0098). */
export const STAFF_ROLE = 'staff' satisfies Role;

export const { canAssignRole, highestRank, isRole } = ROLE_LADDER;

/**
 * Whether a session's shop could have given it roles (ADR 0098): it acts for
 * an organization, as something more than a buyer. Nobody else is looked up —
 * an operator outside a shop and a storefront buyer hold no shop's role.
 */
export const mayHoldShopRoles = (session: {
  readonly roles: readonly string[];
  readonly organizationId?: string | undefined;
}): boolean =>
  session.organizationId !== undefined &&
  !session.roles.every(role => role === BUYER_ROLE);

/**
 * Whether a session is a storefront buyer's (ADR 0093): it holds `buyer` and
 * nothing else, and acts for no organization. An office session acts as a
 * buyer nowhere — its wildcards would cover every buyer read, and its party
 * is a member of staff, never a customer — and an office account with no
 * membership yet falls back to the same party role, so the roles decide.
 */
export const isBuyerSession = (session: {
  readonly roles: readonly string[];
  readonly organizationId?: string | undefined;
}): boolean =>
  session.organizationId === undefined &&
  session.roles.length > 0 &&
  session.roles.every(role => role === BUYER_ROLE);
