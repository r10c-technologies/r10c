import { type Permission, permissionForUseCase } from '@entifix/authz';
import { type EntifixFailure, NotFound, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { Role } from '../../entities/role';
import {
  InvalidRole,
  RoleGrantsAboveActor,
  RoleGrantsUngrantable,
} from '../../failures/role-failures';
import { RoleAssignmentsTag } from '../../ports/role-assignments';
import { checkedPermissions, type RoleAuthor } from '../../values/role-grants';

export const RolePermissionsPayload = Schema.Struct({
  permissions: Schema.Array(Schema.String),
});
export type RolePermissionsPayload = typeof RolePermissionsPayload.Type;

/**
 * Set what a shop's role grants (ADR 0098) — the one write of its
 * permissions. A generic save of a role names and renames it and carries the
 * stored permissions across, the way a price's tiers are written only by
 * their own verb: the permissions are chosen from a picker the generic form
 * cannot draw, and a save must not wipe what it never showed.
 *
 * Both ceilings hold here as on every save: only what a shop's role may
 * grant, only from the modules the shop has, only what the author holds.
 */
@useCase({
  entity: Role,
  key: 'set-permissions',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:role.useCases.setPermissions',
  payload: RolePermissionsPayload,
  form: 'role-permissions',
  errors: [InvalidRole, RoleGrantsUngrantable, RoleGrantsAboveActor, NotFound],
})
export class SetRolePermissionsUC {
  static run(input: {
    readonly roleId: string;
    readonly author: RoleAuthor;
    readonly payload: RolePermissionsPayload;
  }): Effect.Effect<
    { readonly permissions: readonly Permission[] },
    | InvalidRole
    | RoleGrantsUngrantable
    | RoleGrantsAboveActor
    | NotFound
    | EntifixFailure,
    RoleAssignmentsTag
  > {
    return Effect.gen(function* () {
      const assignments = yield* RoleAssignmentsTag;
      const { organizationId } = input.author;
      // Read first: another shop's role is missing before it is judged.
      yield* assignments.permissionsOf(organizationId, input.roleId);
      const permissions = yield* checkedPermissions(
        input.payload.permissions,
        input.author,
      );
      yield* assignments.setPermissions(
        organizationId,
        input.roleId,
        permissions,
      );
      return { permissions };
    });
  }
}

export const SET_ROLE_PERMISSIONS = permissionForUseCase(SetRolePermissionsUC);

/**
 * What a generic save of a role writes for its permissions: the stored ones,
 * whatever the body said, and none for a new role — which grants nothing until
 * `set-permissions` says what. A role of another shop is `NotFound`.
 */
export const withStoredPermissions = (
  role: Role,
  organizationId: string,
): Effect.Effect<Role, NotFound | EntifixFailure, RoleAssignmentsTag> =>
  Effect.gen(function* () {
    role.permissions =
      role.id == null
        ? []
        : yield* (yield* RoleAssignmentsTag).permissionsOf(
            organizationId,
            String(role.id),
          );
    return role;
  });
