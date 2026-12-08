import { permissionForUseCase } from '@entifix/authz';
import { type EntifixFailure, NotFound, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { Membership } from '../../entities/membership';
import { UnknownRole } from '../../failures/role-failures';
import { RoleAssignmentsTag } from '../../ports/role-assignments';

export const RoleAssignmentPayload = Schema.Struct({
  roleIds: Schema.Array(Schema.String),
});
export type RoleAssignmentPayload = typeof RoleAssignmentPayload.Type;

/**
 * A shop admin sets which of the shop's roles a member holds (ADR 0098). Only
 * the shop's own roles: an id from another shop is refused as unknown, so a
 * role cannot be borrowed across organizations. The grant reaches every
 * service at its next resolution — bounded by the resolver's cache, never by
 * a token.
 */
@useCase({
  entity: Membership,
  key: 'assign-roles',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:membership.useCases.assignRoles',
  payload: RoleAssignmentPayload,
  form: 'membership-roles',
  errors: [UnknownRole, NotFound],
})
export class AssignRolesUC {
  static run(input: {
    readonly organizationId: string;
    readonly membershipId: string;
    readonly payload: RoleAssignmentPayload;
  }): Effect.Effect<
    { readonly roleIds: readonly string[] },
    UnknownRole | NotFound | EntifixFailure,
    RoleAssignmentsTag
  > {
    return Effect.gen(function* () {
      const assignments = yield* RoleAssignmentsTag;
      const roleIds = Array.from(new Set(input.payload.roleIds));
      const own = new Set(
        yield* assignments.ownRoles(input.organizationId, roleIds),
      );
      const foreign = roleIds.find(each => !own.has(each));
      if (foreign !== undefined) {
        return yield* Effect.fail(new UnknownRole({ roleId: foreign }));
      }
      yield* assignments.assign(
        input.organizationId,
        input.membershipId,
        roleIds,
      );
      return { roleIds };
    });
  }
}

export const ASSIGN_ROLES = permissionForUseCase(AssignRolesUC);
