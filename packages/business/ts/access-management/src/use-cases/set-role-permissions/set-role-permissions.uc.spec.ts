import { NotFound } from '@entifix/core';
import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import { Role } from '../../entities/role/index.js';
import { RoleAssignmentsTag } from '../../ports/role-assignments.js';
import {
  SET_ROLE_PERMISSIONS,
  SetRolePermissionsUC,
  withStoredPermissions,
} from './set-role-permissions.uc.js';

const SELL = 'sales-management:sales-channel:sell';
const STOCK = 'stock-management:stock-movement:write';

const world = () => {
  const roles = new Map<string, readonly string[]>([['org-1/r-1', [SELL]]]);
  const key = (organizationId: string, roleId: string) =>
    `${organizationId}/${roleId}`;
  const port = {
    holders: () => Effect.succeed(0),
    ownRoles: () => Effect.succeed([]),
    assign: () => Effect.void,
    deleteRole: () => Effect.void,
    rolePermissionsOf: () => Effect.succeed([]),
    permissionsOf: (organizationId: string, roleId: string) => {
      const stored = roles.get(key(organizationId, roleId));
      return stored === undefined
        ? Effect.fail(new NotFound({ entity: 'role' }))
        : Effect.succeed(stored as never);
    },
    setPermissions: (
      organizationId: string,
      roleId: string,
      permissions: readonly string[],
    ) =>
      Effect.sync(() => {
        roles.set(key(organizationId, roleId), permissions);
      }),
  };
  const run = <A, E>(effect: Effect.Effect<A, E, RoleAssignmentsTag>) =>
    Effect.runSyncExit(Effect.provideService(effect, RoleAssignmentsTag, port));
  return { roles, run };
};

const author = (organizationId = 'org-1') => ({
  organizationId,
  entitledDomains: ['sales-management'],
  holds: () => true,
});

describe('SetRolePermissionsUC (ADR 0098)', () => {
  it('writes the shop’s role what it is given, once each', () => {
    const { roles, run } = world();
    const exit = run(
      SetRolePermissionsUC.run({
        roleId: 'r-1',
        author: author(),
        payload: { permissions: [SELL, ` ${SELL} `] },
      }),
    );
    expect(exit).toEqual(Exit.succeed({ permissions: [SELL] }));
    expect(roles.get('org-1/r-1')).toEqual([SELL]);
  });

  it('refuses a module the shop lacks, writing nothing', () => {
    const { roles, run } = world();
    const exit = run(
      SetRolePermissionsUC.run({
        roleId: 'r-1',
        author: author(),
        payload: { permissions: [STOCK] },
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(roles.get('org-1/r-1')).toEqual([SELL]);
  });

  it('answers another shop’s role as missing', () => {
    const { run } = world();
    expect(
      run(
        SetRolePermissionsUC.run({
          roleId: 'r-1',
          author: author('org-2'),
          payload: { permissions: [] },
        }),
      ),
    ).toEqual(Exit.fail(new NotFound({ entity: 'role' })));
  });

  it('derives its permission from the descriptor', () => {
    expect(SET_ROLE_PERMISSIONS).toBe('access-management:role:set-permissions');
  });
});

describe('withStoredPermissions', () => {
  it('carries a stored role’s permissions over whatever the body said', () => {
    const { run } = world();
    const role = new Role('org-1', 'Cajero');
    role.id = 'r-1';
    role.permissions = [STOCK] as never;
    expect(run(withStoredPermissions(role, 'org-1'))).toEqual(
      Exit.succeed(expect.objectContaining({ permissions: [SELL] })),
    );
  });

  it('starts a new role with none', () => {
    const { run } = world();
    const role = new Role('org-1', 'Cajero');
    role.permissions = [SELL] as never;
    expect(run(withStoredPermissions(role, 'org-1'))).toEqual(
      Exit.succeed(expect.objectContaining({ permissions: [] })),
    );
  });
});
