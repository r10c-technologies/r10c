import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import { OrganizationEntitlementTag } from '../../ports/organization-entitlement.js';
import { RoleAssignmentsTag } from '../../ports/role-assignments.js';
import { removeRole, resolveMemberGrants } from './member-grants.js';

const SELL = 'sales-management:sales-channel:sell';
const STOCK = 'stock-management:stock-movement:write';

const world = (held: readonly string[], holders = 0) => {
  const reads: string[] = [];
  const deleted: string[] = [];
  const provide = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      RoleAssignmentsTag | OrganizationEntitlementTag
    >,
  ) =>
    effect.pipe(
      Effect.provideService(RoleAssignmentsTag, {
        holders: () => Effect.succeed(holders),
        ownRoles: (organizationId, roleIds) =>
          Effect.succeed(organizationId === 'org-1' ? roleIds : []),
        assign: () => Effect.void,
        permissionsOf: () => Effect.succeed([]),
        setPermissions: () => Effect.void,
        deleteRole: (_organizationId, roleId) =>
          Effect.sync(() => {
            deleted.push(roleId);
          }),
        rolePermissionsOf: () => Effect.succeed(held as never),
      }),
      Effect.provideService(OrganizationEntitlementTag, {
        domainsOf: organizationId =>
          Effect.sync(() => {
            reads.push(organizationId);
            return ['sales-management'];
          }),
      }),
    );
  return { provide, reads, deleted };
};

describe('resolveMemberGrants', () => {
  it('answers the roles’ permissions within the shop’s modules today', () => {
    const w = world([SELL, STOCK]);
    expect(
      Effect.runSync(w.provide(resolveMemberGrants('org-1', 'p-1'))),
    ).toEqual([SELL]);
    expect(w.reads).toEqual(['org-1']);
  });

  it('answers nothing for a member holding no role, reading no entitlement', () => {
    const w = world([]);
    expect(
      Effect.runSync(w.provide(resolveMemberGrants('org-1', 'p-1'))),
    ).toEqual([]);
    expect(w.reads).toEqual([]);
  });
});

describe('removeRole', () => {
  it('deletes a role nobody holds', () => {
    const w = world([], 0);
    Effect.runSync(w.provide(removeRole('org-1', 'r-1')));
    expect(w.deleted).toEqual(['r-1']);
  });

  it('refuses a role still held, deleting nothing', () => {
    const w = world([], 2);
    const exit = Effect.runSyncExit(w.provide(removeRole('org-1', 'r-1')));
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { code: 'roleInUse', members: 2 },
    });
    expect(w.deleted).toEqual([]);
  });

  it("refuses another shop's role as not found, counting nothing", () => {
    const w = world([], 3);
    const exit = Effect.runSyncExit(w.provide(removeRole('org-2', 'r-1')));
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { code: 'notFound' },
    });
    expect(w.deleted).toEqual([]);
  });
});
