import type { Permission } from '@entifix/authz';
import { NotFound, type TechnicalFailure } from '@entifix/core';
import { Effect } from 'effect';

import { RoleInUse } from '../../failures/role-failures';
import { OrganizationEntitlementTag } from '../../ports/organization-entitlement';
import { RoleAssignmentsTag } from '../../ports/role-assignments';
import { memberGrants } from '../../values/role-grants';

/**
 * What `partyId` may do in `organizationId` by the roles the shop assigned it
 * (ADR 0098): the roles as stored, kept within what a shop's role may grant
 * and what the shop is provisioned for now. A member holding no role is
 * answered without reading the entitlement.
 */
export const resolveMemberGrants = (
  organizationId: string,
  partyId: string,
): Effect.Effect<
  readonly Permission[],
  TechnicalFailure,
  RoleAssignmentsTag | OrganizationEntitlementTag
> =>
  Effect.gen(function* () {
    const held = yield* (yield* RoleAssignmentsTag).rolePermissionsOf(
      organizationId,
      partyId,
    );
    if (held.length === 0) return [];
    const domains = yield* (yield* OrganizationEntitlementTag).domainsOf(
      organizationId,
    );
    return memberGrants(held, domains);
  });

/**
 * Delete a shop's role, refused while a member still holds it: unassigning is
 * a decision about a person, and a delete must not make it silently. An
 * assignment racing the delete can still name the role after it is gone; a
 * missing role grants nothing, so the race costs a dangling id, never a grant.
 * Another shop's role is not found before anything about it is counted: who
 * holds it is that shop's to know.
 */
export const removeRole = (
  organizationId: string,
  roleId: string,
): Effect.Effect<
  void,
  RoleInUse | NotFound | TechnicalFailure,
  RoleAssignmentsTag
> =>
  Effect.gen(function* () {
    const assignments = yield* RoleAssignmentsTag;
    const own = yield* assignments.ownRoles(organizationId, [roleId]);
    if (!own.includes(roleId)) {
      return yield* Effect.fail(new NotFound({ entity: 'role' }));
    }
    const members = yield* assignments.holders(roleId);
    if (members > 0) {
      return yield* Effect.fail(new RoleInUse({ roleId, members }));
    }
    yield* assignments.deleteRole(organizationId, roleId);
  });
