import { NotFound } from '@entifix/core';
import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import { RoleAssignmentsTag } from '../../ports/role-assignments.js';
import { ASSIGN_ROLES, AssignRolesUC } from './assign-roles.uc.js';

const portWith = (own: readonly string[]) => {
  const assigned: unknown[] = [];
  return {
    assigned,
    port: {
      holders: () => Effect.succeed(0),
      ownRoles: (_organizationId: string, roleIds: readonly string[]) =>
        Effect.succeed(roleIds.filter(each => own.includes(each))),
      assign: (
        organizationId: string,
        membershipId: string,
        roleIds: readonly string[],
      ) =>
        membershipId === 'm-gone'
          ? Effect.fail(new NotFound({ entity: 'membership' }))
          : Effect.sync(() => {
              assigned.push({ organizationId, membershipId, roleIds });
            }),
      permissionsOf: () => Effect.succeed([]),
      setPermissions: () => Effect.void,
      deleteRole: () => Effect.void,
      rolePermissionsOf: () => Effect.succeed([]),
    },
  };
};

const run = (
  own: readonly string[],
  membershipId: string,
  roleIds: readonly string[],
) => {
  const { port, assigned } = portWith(own);
  const exit = Effect.runSyncExit(
    AssignRolesUC.run({
      organizationId: 'org-1',
      membershipId,
      payload: { roleIds },
    }).pipe(Effect.provideService(RoleAssignmentsTag, port)),
  );
  return { exit, assigned };
};

describe('AssignRolesUC', () => {
  it('sets the shop’s own roles on the member, each once', () => {
    const { exit, assigned } = run(['r-cashier', 'r-stock'], 'm-1', [
      'r-cashier',
      'r-stock',
      'r-cashier',
    ]);
    expect(Exit.isSuccess(exit) && exit.value).toEqual({
      roleIds: ['r-cashier', 'r-stock'],
    });
    expect(assigned).toEqual([
      {
        organizationId: 'org-1',
        membershipId: 'm-1',
        roleIds: ['r-cashier', 'r-stock'],
      },
    ]);
  });

  it('refuses a role that is not the shop’s, assigning nothing', () => {
    const { exit, assigned } = run(['r-cashier'], 'm-1', [
      'r-cashier',
      'r-elsewhere',
    ]);
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { code: 'unknownRole', roleId: 'r-elsewhere' },
    });
    expect(assigned).toEqual([]);
  });

  it('answers a membership outside the shop as missing', () => {
    const { exit } = run([], 'm-gone', []);
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { _tag: 'NotFound' },
    });
  });

  it('derives its permission from its own descriptor', () => {
    expect(ASSIGN_ROLES).toBe('access-management:membership:assign-roles');
  });
});
