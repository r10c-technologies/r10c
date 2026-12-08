import type { Permission } from '@entifix/authz';
import { ungrantablePermissions } from '@r10c/business-ts-authz-grants';
import { Effect } from 'effect';

import type { Role } from '../entities/role';
import {
  InvalidRole,
  RoleGrantsAboveActor,
  RoleGrantsUngrantable,
} from '../failures/role-failures';
import {
  isPermissionEntitled,
  unentitledPermissions,
} from './entitlement-ceiling';

const PERMISSION = /^[a-z0-9-]+:[a-z0-9*-]+:[a-z0-9*-]+$/;

/** Who is saving a role: what the shop is provisioned for, and what they hold. */
export interface RoleAuthor {
  readonly organizationId: string;
  readonly entitledDomains: readonly string[];
  /** Whether the author holds `permission`, by the same policy every service decides with. */
  readonly holds: (permission: Permission) => boolean;
}

const distinct = (permissions: readonly string[]): readonly string[] =>
  Array.from(new Set(permissions.map(each => each.trim())));

/**
 * A role renamed, its permissions untouched: in the author's organization,
 * and named. A generic save carries the stored permissions across and never
 * judges them — a module the shop has since lost would otherwise lock the
 * role against a rename, while its grants already drop out where a member's
 * roles are resolved ({@link memberGrants}). `set-permissions` alone runs the
 * ceilings, on what it writes.
 */
export const namedRole = (
  role: Role,
  organizationId: string,
): Effect.Effect<Role, InvalidRole> =>
  Effect.gen(function* () {
    const name = role.name.trim();
    if (name === '')
      return yield* Effect.fail(new InvalidRole({ field: 'name' }));
    role.organizationId = organizationId;
    role.name = name;
    return role;
  });

/**
 * The permissions a role may be given, as they may be stored: well formed,
 * de-duplicated, and granting nothing past either ceiling (ADR 0007, ADR 0098).
 *
 * - **What a shop's role may grant at all** — `GRANTABLE_PERMISSIONS`, so never
 *   a shop's own administration nor the platform's vocabulary — **and what the
 *   shop is provisioned for**, its entitlement. One refusal for both, because
 *   both are "not here".
 * - **What the author holds.** An admin cannot mint a role above themselves,
 *   however the list was crafted.
 */
export const checkedPermissions = (
  permissions: readonly string[],
  author: RoleAuthor,
): Effect.Effect<
  readonly Permission[],
  InvalidRole | RoleGrantsUngrantable | RoleGrantsAboveActor
> =>
  Effect.gen(function* () {
    const listed = distinct(permissions);
    if (listed.some(each => !PERMISSION.test(each))) {
      return yield* Effect.fail(new InvalidRole({ field: 'permissions' }));
    }
    const typed = listed as readonly Permission[];
    const outside = Array.from(
      new Set([
        ...ungrantablePermissions(typed),
        ...unentitledPermissions(author.entitledDomains, typed),
      ]),
    );
    if (outside.length > 0) {
      return yield* Effect.fail(
        new RoleGrantsUngrantable({ permissions: outside }),
      );
    }
    const above = typed.filter(each => !author.holds(each));
    if (above.length > 0) {
      return yield* Effect.fail(
        new RoleGrantsAboveActor({ permissions: above }),
      );
    }
    return typed;
  });

/**
 * What a member's roles grant them today: the union of their roles'
 * permissions, kept to what a shop's role may grant and to what the
 * organization is **now** provisioned for — by the same ceiling a save runs —
 * so withdrawing a module takes its grants away at the next resolution,
 * without editing a single role.
 */
export const memberGrants = (
  held: readonly Permission[],
  entitledDomains: readonly string[],
): readonly Permission[] => {
  const granted = distinct(held) as readonly Permission[];
  const ungrantable = new Set(ungrantablePermissions(granted));
  return granted.filter(
    each =>
      !ungrantable.has(each) && isPermissionEntitled(entitledDomains, each),
  );
};
