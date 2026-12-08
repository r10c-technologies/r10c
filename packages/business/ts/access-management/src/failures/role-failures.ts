import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/** A role was saved without a name, or naming something that is not a permission. */
export class InvalidRole extends Failure.invalid<InvalidRole>()(
  'InvalidRole',
  'invalidRole',
  { field: Schema.Literals(['name', 'permissions']) },
  { message: ({ field }) => `the role's ${field} is not valid` },
) {}

/**
 * A role asked for a permission a shop's role may never grant — the shop's own
 * administration, the platform's vocabulary — or one its organization is not
 * provisioned for (ADR 0007's second ceiling).
 */
export class RoleGrantsUngrantable extends Failure.invalid<RoleGrantsUngrantable>()(
  'RoleGrantsUngrantable',
  'roleGrantsUngrantable',
  { permissions: Schema.Array(Schema.String) },
  {
    message: ({ permissions }) =>
      `a shop's role cannot grant ${permissions.join(', ')}`,
  },
) {}

/** A role asked for more than the person saving it holds (ADR 0007's first ceiling). */
export class RoleGrantsAboveActor extends Failure.forbidden<RoleGrantsAboveActor>()(
  'RoleGrantsAboveActor',
  'roleGrantsAboveActor',
  { permissions: Schema.Array(Schema.String) },
  {
    message: ({ permissions }) =>
      `you cannot grant what you do not hold: ${permissions.join(', ')}`,
  },
) {}

/** A role still assigned to a member cannot be deleted: unassign it first. */
export class RoleInUse extends Failure.conflict<RoleInUse>()(
  'RoleInUse',
  'roleInUse',
  { roleId: Schema.String, members: Schema.Number },
  {
    message: ({ members }) =>
      `the role is still assigned to ${members} member${members === 1 ? '' : 's'}`,
  },
) {}

/** An assignment named a role that is not one of the member's organization's. */
export class UnknownRole extends Failure.invalid<UnknownRole>()(
  'UnknownRole',
  'unknownRole',
  { roleId: Schema.String },
  { message: ({ roleId }) => `"${roleId}" is not one of this shop's roles` },
) {}
