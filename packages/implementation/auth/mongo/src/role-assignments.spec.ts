import { MongoDatabaseTag } from '@entifix/mongo';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import { RoleAssignmentsTag } from '@r10c/business-ts-access-management';
import { Effect, Exit } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  makeMongoRoleAssignments,
  MongoRoleAssignmentsLayer,
} from './role-assignments.js';

const seeded = () => {
  const fake = makeFakeMongoDb({
    role: [
      {
        id: 'r-cashier',
        organizationId: 'org-1',
        permissions: ['sales-management:sales-channel:sell'],
      },
      {
        id: 'r-stock',
        organizationId: 'org-1',
        permissions: ['stock-management:stock-item:read', 7],
      },
      {
        id: 'r-other',
        organizationId: 'org-2',
        permissions: ['sales-management:*:read'],
      },
    ],
    membership: [
      {
        id: 'm-grace',
        organizationId: 'org-1',
        partyId: 'p-grace',
        roleIds: ['r-cashier', 'r-other'],
      },
      { id: 'm-ana', organizationId: 'org-1', partyId: 'p-ana', roleIds: [] },
      {
        id: 'm-bo',
        organizationId: 'org-2',
        partyId: 'p-bo',
        roleIds: ['r-other'],
      },
    ],
  });
  return { fake, port: makeMongoRoleAssignments(fake.db as Db) };
};

const run = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromiseExit(effect);

describe('the role assignments over the auth store (ADR 0098)', () => {
  it('counts who holds a role', async () => {
    const { port } = seeded();
    expect(await run(port.holders('r-other'))).toEqual(Exit.succeed(2));
    expect(await run(port.holders('r-stock'))).toEqual(Exit.succeed(0));
  });

  it('keeps only the shop’s own roles', async () => {
    const { port } = seeded();
    expect(
      await run(port.ownRoles('org-1', ['r-cashier', 'r-other', 'r-missing'])),
    ).toEqual(Exit.succeed(['r-cashier']));
  });

  it('assigns within the shop, and answers another shop’s member as missing', async () => {
    const { port, fake } = seeded();
    expect(await run(port.assign('org-1', 'm-ana', ['r-stock']))).toEqual(
      Exit.succeed(undefined),
    );
    expect(
      fake.read('membership').find(row => row['id'] === 'm-ana'),
    ).toMatchObject({
      roleIds: ['r-stock'],
    });
    const foreign = await run(port.assign('org-1', 'm-bo', ['r-stock']));
    expect(Exit.isFailure(foreign) && foreign.cause.reasons[0]).toMatchObject({
      error: { _tag: 'NotFound' },
    });
  });

  it('reads and writes the shop’s own role’s permissions, and no other shop’s', async () => {
    const { port, fake } = seeded();
    expect(await run(port.permissionsOf('org-1', 'r-stock'))).toEqual(
      Exit.succeed(['stock-management:stock-item:read']),
    );
    expect(
      await run(
        port.setPermissions('org-1', 'r-stock', [
          'stock-management:stock-movement:read',
        ]),
      ),
    ).toEqual(Exit.succeed(undefined));
    expect(
      fake.read('role').find(row => row['id'] === 'r-stock')?.['permissions'],
    ).toEqual(['stock-management:stock-movement:read']);
    for (const foreign of <Exit.Exit<unknown, unknown>[]>[
      await run(port.permissionsOf('org-1', 'r-other')),
      await run(port.setPermissions('org-1', 'r-other', [])),
    ])
      expect(Exit.isFailure(foreign) && foreign.cause.reasons[0]).toMatchObject(
        {
          error: { _tag: 'NotFound' },
        },
      );
  });

  it('deletes the shop’s own role, and answers another shop’s as missing', async () => {
    const { port, fake } = seeded();
    expect(await run(port.deleteRole('org-1', 'r-stock'))).toEqual(
      Exit.succeed(undefined),
    );
    expect(fake.read('role').map(row => row['id'])).toEqual([
      'r-cashier',
      'r-other',
    ]);
    const foreign = await run(port.deleteRole('org-1', 'r-other'));
    expect(Exit.isFailure(foreign) && foreign.cause.reasons[0]).toMatchObject({
      error: { _tag: 'NotFound' },
    });
  });

  it('reads a member’s roles’ permissions, never another shop’s role', async () => {
    const { port } = seeded();
    expect(await run(port.rolePermissionsOf('org-1', 'p-grace'))).toEqual(
      Exit.succeed(['sales-management:sales-channel:sell']),
    );
    expect(await run(port.rolePermissionsOf('org-1', 'p-ana'))).toEqual(
      Exit.succeed([]),
    );
    expect(await run(port.rolePermissionsOf('org-1', 'p-nobody'))).toEqual(
      Exit.succeed([]),
    );
  });

  it('fails as the store being unavailable on every read and write', async () => {
    const { port, fake } = seeded();
    fake.failWith(new Error('down'));
    for (const exit of <Exit.Exit<unknown, unknown>[]>[
      await run(port.holders('r-1')),
      await run(port.ownRoles('org-1', ['r-1'])),
      await run(port.assign('org-1', 'm-ana', [])),
      await run(port.deleteRole('org-1', 'r-stock')),
      await run(port.permissionsOf('org-1', 'r-stock')),
      await run(port.setPermissions('org-1', 'r-stock', [])),
      await run(port.rolePermissionsOf('org-1', 'p-grace')),
    ])
      expect(Exit.isFailure(exit)).toBe(true);
  });

  it('is provided over the service’s database, its indexes ensured', async () => {
    const { fake } = seeded();
    const exit = await Effect.runPromiseExit(
      Effect.flatMap(RoleAssignmentsTag, port => port.holders('r-other')).pipe(
        Effect.provide(MongoRoleAssignmentsLayer),
        Effect.provideService(MongoDatabaseTag, fake.db as Db),
      ),
    );
    expect(exit).toEqual(Exit.succeed(2));
  });
});
