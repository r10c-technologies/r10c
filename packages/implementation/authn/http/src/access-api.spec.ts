import { makeStaticPolicyDecision, PolicyDecisionTag } from '@entifix/authz';
import { type EntityApiContext, RequestPrincipalTag } from '@entifix/business';
import { NotFound } from '@entifix/core';
import {
  OrganizationEntitlementTag,
  Role,
  RoleAssignmentsTag,
} from '@r10c/business-ts-access-management';
import { ROLE_PERMISSIONS } from '@r10c/business-ts-authz-grants';
import { Effect, Exit, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { accessEndpoints, membershipApi, roleApi } from './access-api.js';

const SELL = 'sales-management:sales-channel:sell';
const STOCK_WRITE = 'stock-management:stock-movement:write';

const links = {
  collection: () => [],
  record: () => [],
} as unknown as EntityApiContext['links'];

const contextOf = (principal: Record<string, unknown> | undefined) =>
  ({ principal, links }) as unknown as EntityApiContext;

const ADMIN = contextOf({ roles: ['admin'], organizationId: 'org-1' });

const world = (options: { holders?: number } = {}) => {
  const deleted: string[] = [];
  const assigned: string[] = [];
  const stored = new Map<string, readonly string[]>([['r-1', [SELL]]]);
  const layer = Layer.mergeAll(
    Layer.succeed(
      PolicyDecisionTag,
      makeStaticPolicyDecision(ROLE_PERMISSIONS),
    ),
    Layer.succeed(OrganizationEntitlementTag, {
      domainsOf: () => Effect.succeed(['sales-management']),
    }),
    Layer.succeed(RoleAssignmentsTag, {
      holders: () => Effect.succeed(options.holders ?? 0),
      ownRoles: (_organizationId, roleIds) => Effect.succeed(roleIds),
      assign: (_organizationId, membershipId) =>
        Effect.sync(() => {
          assigned.push(membershipId);
        }),
      permissionsOf: (organizationId, roleId) => {
        const permissions = stored.get(roleId);
        return organizationId !== 'org-1' || permissions === undefined
          ? Effect.fail(new NotFound({ entity: 'role' }))
          : Effect.succeed(permissions as never);
      },
      setPermissions: (_organizationId, roleId, permissions) =>
        Effect.sync(() => {
          stored.set(roleId, permissions);
        }),
      deleteRole: (_organizationId, roleId) =>
        Effect.sync(() => {
          deleted.push(roleId);
        }),
      rolePermissionsOf: (_organizationId, partyId) =>
        Effect.succeed(partyId === 'p-grace' ? [SELL, STOCK_WRITE] : []),
    }),
  );
  const run = (effect: Effect.Effect<unknown, unknown, unknown>) =>
    Effect.runPromiseExit(Effect.provide(effect, layer) as never);
  return { run, deleted, assigned, stored };
};

const roleOf = (permissions: readonly string[]) => {
  const role = new Role('org-elsewhere', ' Cajero ');
  role.permissions = permissions as never;
  return role;
};

const prepare = roleApi.options.prepare;

describe('the role routes (ADR 0098)', () => {
  const [setPermissions] = roleApi.options.useCases;

  it('saves a new role in the admin’s shop, granting nothing yet', async () => {
    const { run } = world();
    const exit = await run(prepare(roleOf([SELL]), ADMIN));
    expect(exit).toEqual(
      Exit.succeed(
        expect.objectContaining({
          organizationId: 'org-1',
          name: 'Cajero',
          permissions: [],
        }),
      ),
    );
  });

  it('renames a role, carrying its stored permissions over the body', async () => {
    const { run } = world();
    const role = roleOf([STOCK_WRITE]);
    role.id = 'r-1';
    expect(await run(prepare(role, ADMIN))).toEqual(
      Exit.succeed(expect.objectContaining({ permissions: [SELL] })),
    );
  });

  it('refuses a caller with no shop', async () => {
    const { run } = world();
    expect(
      await run(prepare(roleOf([]), contextOf({ roles: ['super-admin'] }))),
    ).toEqual(Exit.fail(new NotFound({ entity: 'organization' })));
  });

  it('sets permissions within the shop’s modules and what the caller holds', async () => {
    const { run, stored } = world();
    const set = (context: EntityApiContext, permissions: readonly string[]) =>
      run(
        setPermissions.handler(
          { params: { id: 'r-1' }, payload: { permissions } },
          context,
        ),
      );

    expect(await set(ADMIN, [SELL])).toEqual(
      Exit.succeed({ permissions: [SELL] }),
    );

    const unentitled = await set(ADMIN, [STOCK_WRITE]);
    expect(
      Exit.isFailure(unentitled) && unentitled.cause.reasons[0],
    ).toMatchObject({
      error: { code: 'roleGrantsUngrantable' },
    });

    const staff = (grants: readonly string[]) =>
      contextOf({ roles: ['staff'], organizationId: 'org-1', grants });
    const above = await set(staff([]), [SELL]);
    expect(Exit.isFailure(above) && above.cause.reasons[0]).toMatchObject({
      error: { code: 'roleGrantsAboveActor', permissions: [SELL] },
    });
    expect(await set(staff([SELL]), [SELL])).toEqual(
      Exit.succeed({ permissions: [SELL] }),
    );
    expect(stored.get('r-1')).toEqual([SELL]);
  });

  it('deletes a role nobody holds, and refuses one still held', async () => {
    const remove = roleApi.options.override.delete.handler;
    const free = world();
    expect(await free.run(remove({ params: { id: 'r-1' } }, ADMIN))).toEqual(
      Exit.succeed(expect.objectContaining({ data: { id: 'r-1' } })),
    );
    expect(free.deleted).toEqual(['r-1']);

    const held = world({ holders: 1 });
    const exit = await held.run(remove({ params: { id: 'r-1' } }, ADMIN));
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { code: 'roleInUse' },
    });
    expect(held.deleted).toEqual([]);
  });
});

describe('the membership routes (ADR 0098)', () => {
  const [assignRoles] = membershipApi.options.useCases;

  it('assigns the shop’s roles to a member of the admin’s shop', async () => {
    const { run, assigned } = world();
    const exit = await run(
      assignRoles.handler(
        { params: { id: 'm-1' }, payload: { roleIds: ['r-1'] } },
        ADMIN,
      ),
    );
    expect(exit).toEqual(Exit.succeed({ roleIds: ['r-1'] }));
    expect(assigned).toEqual(['m-1']);
  });

  it('answers a caller with no shop as missing', async () => {
    const { run } = world();
    expect(
      await run(
        assignRoles.handler(
          { params: { id: 'm-1' }, payload: { roleIds: [] } },
          contextOf({ roles: ['super-admin'] }),
        ),
      ),
    ).toEqual(Exit.fail(new NotFound({ entity: 'organization' })));
  });
});

describe('the grant reads (ADR 0098)', () => {
  const [memberGrants, sessionPermissions] = accessEndpoints;

  it('answers a member’s grants to the fleet, within the shop’s modules', async () => {
    const { run } = world();
    expect(
      await run(
        memberGrants.handler({
          query: { organizationId: 'org-1', partyId: 'p-grace' },
        } as never),
      ),
    ).toEqual(Exit.succeed({ permissions: [SELL] }));
  });

  it('answers a session its rung’s permissions and its resolved grants, once each', async () => {
    const { run } = world();
    const exit = await run(
      sessionPermissions.handler({} as never).pipe(
        Effect.provideService(RequestPrincipalTag, {
          roles: ['staff'],
          grants: [SELL, SELL],
        } as never),
      ),
    );
    expect(exit).toEqual(
      Exit.succeed({ permissions: [...ROLE_PERMISSIONS.staff, SELL] }),
    );
    const bare = await run(
      sessionPermissions
        .handler({} as never)
        .pipe(
          Effect.provideService(RequestPrincipalTag, {
            roles: ['staff'],
          } as never),
        ),
    );
    expect(bare).toEqual(
      Exit.succeed({ permissions: [...ROLE_PERMISSIONS.staff] }),
    );
  });
});
