import { NotFound } from '@entifix/core';
import { MongoClientTag, MongoDatabaseTag } from '@entifix/mongo';
import { ensureOutboxIndexes } from '@entifix/mongo/transactions';
import { makeRecordingEventBus } from '@entifix/testing-unit';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import { ORGANIZATION_ANNOUNCED } from '@r10c/business-ts-party-contracts';
import {
  OrganizationLifecycleTag,
  OrganizationNotTransitionable,
  SlugTaken,
} from '@r10c/business-ts-party-management';
import { Effect, Exit, Layer } from 'effect';
import type { Db, MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  ENTITLEMENT_COLLECTION,
  ORGANIZATION_COLLECTION,
} from './organization-announcements.js';
import {
  makeMongoOrganizationLifecycle,
  memberUserIdsOf,
  MongoOrganizationLifecycleLayer,
} from './organization-lifecycle.js';
import { ensurePartyIndexes } from './session-scope.js';

const FISCAL = {
  taxId: '10000003',
  legalName: 'Demo Vendor, S.A.',
  taxRegime: 'general',
  establishmentCode: '1',
};
const ANA = { userId: 'user-ana', fullName: 'Ana' };
const STOCK = 'stock-management';
const SHIPPING = 'shipping-order-management';

const storeWith = async (
  seed: Record<string, Record<string, unknown>[]> = {},
) => {
  const fake = makeFakeMongoDb(seed);
  const db = fake.db as Db;
  await Effect.runPromise(ensureOutboxIndexes(db));
  await Effect.runPromise(ensurePartyIndexes(db));
  const client = { startSession: () => fake.startSession() } as MongoClient;
  const bus = makeRecordingEventBus();
  const lifecycle = makeMongoOrganizationLifecycle(client, db, 'auth', bus, 3);
  return { fake, db, bus, lifecycle };
};

const run = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromiseExit(effect);

const onboarding = {
  organizationId: 'org-new',
  name: 'El Clavo',
  slug: 'el-clavo',
  domains: [STOCK],
  admin: ANA,
};

describe('slugFree and standing', () => {
  it('answers whether a slug is taken', async () => {
    const { lifecycle } = await storeWith({
      [ORGANIZATION_COLLECTION]: [{ id: 'org-1', slug: 'demo' }],
    });
    expect(await Effect.runPromise(lifecycle.slugFree('demo'))).toBe(false);
    expect(await Effect.runPromise(lifecycle.slugFree('otra'))).toBe(true);
  });

  it('reads the status, active when none is stored, NotFound when absent', async () => {
    const { lifecycle } = await storeWith({
      [ORGANIZATION_COLLECTION]: [
        { id: 'org-1', status: 'suspended' },
        { id: 'org-2' },
      ],
    });
    expect(await Effect.runPromise(lifecycle.standing('org-1'))).toBe(
      'suspended',
    );
    expect(await Effect.runPromise(lifecycle.standing('org-2'))).toBe('active');
    expect(await run(lifecycle.standing('org-9'))).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('onboard', () => {
  it('writes the shop, its modules and its admin in one unit', async () => {
    const { fake, lifecycle, bus } = await storeWith();
    await Effect.runPromise(lifecycle.onboard(onboarding));

    expect(fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({
        id: 'org-new',
        name: 'El Clavo',
        slug: 'el-clavo',
        status: 'active',
        statusReason: '',
        sampleStore: false,
      }),
    ]);
    expect(fake.read(ENTITLEMENT_COLLECTION)).toEqual([
      expect.objectContaining({
        id: 'entitlement-org-new',
        organizationId: 'org-new',
        domains: [STOCK],
      }),
    ]);
    expect(fake.read('individual')).toEqual([
      expect.objectContaining({
        id: 'party-user-ana',
        userId: 'user-ana',
        fullName: 'Ana',
      }),
    ]);
    expect(fake.read('party-role')).toEqual([
      expect.objectContaining({
        id: 'party-role-user-ana-vendor-org-new',
        partyId: 'party-user-ana',
        role: 'vendor',
        organizationId: 'org-new',
      }),
    ]);
    expect(fake.read('membership')).toEqual([
      expect.objectContaining({
        id: 'membership-user-ana-org-new',
        partyId: 'party-user-ana',
        organizationId: 'org-new',
        roleIds: [],
        isDefault: true,
      }),
    ]);
    // No fiscal identity yet, so nothing to tell the storefront.
    expect(bus.published).toEqual([]);
  });

  it('refuses a slug another shop holds, writing nothing', async () => {
    const { fake, lifecycle } = await storeWith({
      [ORGANIZATION_COLLECTION]: [{ id: 'org-1', slug: 'el-clavo' }],
    });
    expect(await run(lifecycle.onboard(onboarding))).toEqual(
      Exit.fail(new SlugTaken({ slug: 'el-clavo' })),
    );
    expect(fake.read('membership')).toEqual([]);
    expect(fake.read(ENTITLEMENT_COLLECTION)).toEqual([]);
  });

  it('keeps an admin s party and makes a second shop not their default', async () => {
    const { fake, lifecycle } = await storeWith({
      individual: [{ id: 'party-ana', userId: 'user-ana', fullName: 'Ana' }],
      membership: [
        { id: 'm-1', partyId: 'party-ana', organizationId: 'org-1' },
      ],
    });
    await Effect.runPromise(lifecycle.onboard(onboarding));
    expect(fake.read('individual')).toHaveLength(1);
    expect(fake.read('membership')).toContainEqual(
      expect.objectContaining({
        partyId: 'party-ana',
        organizationId: 'org-new',
        isDefault: false,
      }),
    );
  });
});

describe('setDomains', () => {
  const announced = {
    [ORGANIZATION_COLLECTION]: [
      {
        id: 'org-1',
        name: 'Demo',
        slug: 'demo',
        status: 'active',
        ...FISCAL,
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ],
    [ENTITLEMENT_COLLECTION]: [
      { id: 'entitlement-org-1', organizationId: 'org-1', domains: [STOCK] },
    ],
    individual: [{ id: 'party-ana', userId: 'user-ana' }],
    membership: [{ id: 'm-1', partyId: 'party-ana', organizationId: 'org-1' }],
  };

  it('replaces the modules, re-announces at once and names the members', async () => {
    const { fake, lifecycle, bus } = await storeWith(announced);
    const members = await Effect.runPromise(
      lifecycle.setDomains('org-1', [SHIPPING]),
    );
    expect(members).toEqual(['user-ana']);
    expect(fake.read(ENTITLEMENT_COLLECTION)).toEqual([
      expect.objectContaining({ domains: [SHIPPING] }),
    ]);
    expect(bus.published).toEqual([
      expect.objectContaining({
        name: ORGANIZATION_ANNOUNCED,
        data: expect.objectContaining({
          holdsStock: false,
          acceptsCod: true,
          suspended: false,
        }),
      }),
    ]);
  });

  it('refuses a suspended shop', async () => {
    const { lifecycle } = await storeWith({
      [ORGANIZATION_COLLECTION]: [{ id: 'org-1', status: 'suspended' }],
    });
    expect(await run(lifecycle.setDomains('org-1', [STOCK]))).toEqual(
      Exit.fail(
        new OrganizationNotTransitionable({
          organizationId: 'org-1',
          standing: 'suspended',
          transition: 'set-entitlements',
        }),
      ),
    );
  });

  it('answers NotFound for a shop that does not exist', async () => {
    const { lifecycle } = await storeWith();
    expect(await run(lifecycle.setDomains('org-9', [STOCK]))).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });

  it('takes a shop with no stored status as active', async () => {
    const { lifecycle } = await storeWith({
      [ORGANIZATION_COLLECTION]: [{ id: 'org-1', name: 'Demo' }],
    });
    expect(await run(lifecycle.setDomains('org-1', [STOCK]))).toEqual(
      Exit.succeed([]),
    );
  });
});

describe('transition', () => {
  const seed = (status: string) => ({
    [ORGANIZATION_COLLECTION]: [
      {
        id: 'org-1',
        name: 'Demo',
        slug: 'demo',
        status,
        ...FISCAL,
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ],
  });

  it('suspends with the reason and announces the shop suspended', async () => {
    const { fake, lifecycle, bus } = await storeWith(seed('active'));
    await Effect.runPromise(lifecycle.transition('org-1', 'suspend', 'unpaid'));
    expect(fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({ status: 'suspended', statusReason: 'unpaid' }),
    ]);
    expect(bus.published).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ suspended: true }),
      }),
    ]);
  });

  it('reinstates a suspended shop and announces it selling again', async () => {
    const { fake, lifecycle, bus } = await storeWith(seed('suspended'));
    await Effect.runPromise(lifecycle.transition('org-1', 'reinstate', ''));
    expect(fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({ status: 'active', statusReason: '' }),
    ]);
    expect(bus.published).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ suspended: false }),
      }),
    ]);
  });

  it('refuses a move from the wrong status', async () => {
    const { lifecycle } = await storeWith(seed('active'));
    expect(await run(lifecycle.transition('org-1', 'reinstate', ''))).toEqual(
      Exit.fail(
        new OrganizationNotTransitionable({
          organizationId: 'org-1',
          standing: 'active',
          transition: 'reinstate',
        }),
      ),
    );
  });
});

describe('addMember', () => {
  const ADMIT = 'invite-admin' as const;
  const seed = {
    [ORGANIZATION_COLLECTION]: [
      {
        id: 'org-1',
        name: 'Demo',
        status: 'active',
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ],
  };

  it('adds the admin without moving the shop s stamp', async () => {
    const { fake, lifecycle, bus } = await storeWith(seed);
    expect(
      await Effect.runPromise(lifecycle.addMember('org-1', ANA, ADMIT)),
    ).toEqual({
      membership: 'added',
      membershipId: `membership-${ANA.userId}-org-1`,
    });
    expect(fake.read('membership')).toEqual([
      expect.objectContaining({ memberName: ANA.fullName, roleIds: [] }),
    ]);
    expect(fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      }),
    ]);
    expect(bus.published).toEqual([]);
  });

  it('answers already-member for someone invited again', async () => {
    const { fake, lifecycle } = await storeWith(seed);
    await Effect.runPromise(lifecycle.addMember('org-1', ANA, ADMIT));
    expect(
      await Effect.runPromise(lifecycle.addMember('org-1', ANA, ADMIT)),
    ).toMatchObject({ membership: 'already-member' });
    expect(fake.read('membership')).toHaveLength(1);
  });

  it('finds a member the seed wrote under its own ids, and writes no second row', async () => {
    const { fake, lifecycle } = await storeWith({
      ...seed,
      individual: [{ id: 'party-seeded', userId: ANA.userId }],
      membership: [
        {
          id: 'membership-seeded',
          partyId: 'party-seeded',
          organizationId: 'org-1',
          isDefault: true,
        },
      ],
      'party-role': [
        {
          id: 'party-role-seeded',
          partyId: 'party-seeded',
          role: 'vendor',
          organizationId: 'org-1',
        },
      ],
    });

    expect(
      await Effect.runPromise(lifecycle.addMember('org-1', ANA, ADMIT)),
    ).toEqual({
      membership: 'already-member',
      membershipId: 'membership-seeded',
    });
    expect(fake.read('membership')).toEqual([
      expect.objectContaining({ id: 'membership-seeded', isDefault: true }),
    ]);
    expect(fake.read('party-role')).toEqual([
      expect.objectContaining({ id: 'party-role-seeded' }),
    ]);
  });

  it('writes a new member s rows with the filter they are found by', async () => {
    const { fake, lifecycle } = await storeWith(seed);
    await Effect.runPromise(lifecycle.addMember('org-1', ANA, 'invite-staff'));
    expect(fake.read('membership')).toEqual([
      expect.objectContaining({ organizationId: 'org-1', isDefault: true }),
    ]);
    expect(fake.read('party-role')).toEqual([
      expect.objectContaining({ role: 'vendor', organizationId: 'org-1' }),
    ]);
  });
});

describe('memberUserIdsOf', () => {
  it('skips a party with no user id', async () => {
    const { db } = await storeWith({
      membership: [
        { partyId: 'p-1', organizationId: 'org-1' },
        { partyId: 'p-2', organizationId: 'org-1' },
      ],
      individual: [{ id: 'p-1', userId: 'user-1' }, { id: 'p-2' }],
    });
    expect(await Effect.runPromise(memberUserIdsOf(db, 'org-1'))).toEqual([
      'user-1',
    ]);
  });

  it('fails as the store being unavailable', async () => {
    const db = {
      collection: () => ({
        find: () => ({ toArray: () => Promise.reject(new Error('down')) }),
      }),
    } as unknown as Db;
    const exit = await run(memberUserIdsOf(db, 'org-1'));
    expect(JSON.stringify(exit)).toContain('Unavailable');
  });
});

describe('MongoOrganizationLifecycleLayer', () => {
  it('binds the port over the service s store', async () => {
    const { fake, db } = await storeWith();
    const client = { startSession: () => fake.startSession() } as MongoClient;
    const lifecycle = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* OrganizationLifecycleTag;
      }).pipe(
        Effect.provide(
          MongoOrganizationLifecycleLayer.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(MongoClientTag, client),
                Layer.succeed(MongoDatabaseTag, db),
                Layer.succeed(EventSourceTag, 'auth'),
                Layer.succeed(EventBusTag, makeRecordingEventBus()),
                Layer.succeed(OutboxMaxAttempts, 3),
              ),
            ),
          ),
        ),
      ),
    );
    expect(await Effect.runPromise(lifecycle.slugFree('x'))).toBe(true);
  });
});
