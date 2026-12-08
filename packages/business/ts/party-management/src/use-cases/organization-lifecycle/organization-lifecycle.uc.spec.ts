import { SessionStoreTag } from '@entifix/business';
import { NotFound } from '@entifix/core';
import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import type { OrganizationStatus } from '../../entities/organization/index.js';
import {
  InvalidOnboarding,
  OrganizationNotTransitionable,
  SlugTaken,
  UnknownModule,
} from '../../failures/organization-failures.js';
import {
  type Onboarding,
  OrganizationLifecycleTag,
} from '../../ports/organization-lifecycle.js';
import {
  INVITE_ADMIN,
  INVITE_STAFF,
  InviteAdminUC,
  InviteStaffUC,
  modulesOf,
  ONBOARD_ORGANIZATION,
  OnboardOrganizationUC,
  REINSTATE_ORGANIZATION,
  ReinstateOrganizationUC,
  SET_ENTITLEMENTS,
  SetEntitlementsUC,
  SUSPEND_ORGANIZATION,
  SuspendOrganizationUC,
} from './organization-lifecycle.uc.js';

const STOCK = 'stock-management';
const CATALOG = 'product-configuration-management';

/** A lifecycle store and a session store that remember what they were told. */
const world = (options: {
  slugFree?: boolean;
  standing?: OrganizationStatus | 'missing';
  members?: readonly string[];
  revokeMissing?: boolean;
}) => {
  const onboarded: Onboarding[] = [];
  const domains: Array<readonly string[]> = [];
  const moves: Array<[string, string]> = [];
  const admins: string[] = [];
  const admissions: string[] = [];
  const revoked: string[] = [];
  const provide = <A, E>(
    effect: Effect.Effect<A, E, OrganizationLifecycleTag | SessionStoreTag>,
  ) =>
    effect.pipe(
      Effect.provideService(OrganizationLifecycleTag, {
        slugFree: () => Effect.succeed(options.slugFree ?? true),
        standing: () =>
          options.standing === 'missing'
            ? Effect.fail(new NotFound({ entity: 'organization' }))
            : Effect.succeed(options.standing ?? 'active'),
        onboard: onboarding =>
          Effect.sync(() => {
            onboarded.push(onboarding);
          }),
        setDomains: (_, next) =>
          Effect.sync(() => {
            domains.push(next);
            return options.members ?? [];
          }),
        transition: (_, transition, reason) =>
          Effect.sync(() => {
            moves.push([transition, reason]);
            return options.members ?? [];
          }),
        addMember: (_, member, admission) =>
          Effect.sync(() => {
            admins.push(member.userId);
            admissions.push(admission);
            return {
              membership: 'added' as const,
              membershipId: `membership-${member.userId}`,
            };
          }),
      }),
      Effect.provideService(SessionStoreTag, {
        revokeAllForUser: (userId: string) =>
          options.revokeMissing === true
            ? Effect.fail(new NotFound({ entity: 'session' }))
            : Effect.sync(() => {
                revoked.push(userId);
              }),
      } as never),
    );
  return { provide, onboarded, domains, moves, admins, admissions, revoked };
};

const admitted: string[] = [];
const admitAdmin = (email: string, displayName: string) =>
  Effect.sync(() => {
    admitted.push(email);
    return { userId: `user-${email}`, fullName: displayName };
  });

const payload = {
  name: ' Ferretería El Clavo ',
  slug: 'el-clavo',
  domains: [STOCK, CATALOG],
  adminEmail: ' Ana@Clavo.GT ',
  adminDisplayName: ' Ana ',
};

describe('the lifecycle permissions', () => {
  it('derive from the verbs', () => {
    expect([
      ONBOARD_ORGANIZATION,
      SET_ENTITLEMENTS,
      SUSPEND_ORGANIZATION,
      REINSTATE_ORGANIZATION,
      INVITE_ADMIN,
    ]).toEqual([
      'party-management:organization:onboard',
      'party-management:organization:set-entitlements',
      'party-management:organization:suspend',
      'party-management:organization:reinstate',
      'party-management:organization:invite-admin',
    ]);
  });
});

describe('modulesOf', () => {
  it('keeps MODULES order and drops repeats', () => {
    expect(Effect.runSync(modulesOf([STOCK, CATALOG, STOCK]))).toEqual([
      CATALOG,
      STOCK,
    ]);
  });

  it('refuses a domain no shop can have', () => {
    expect(Effect.runSyncExit(modulesOf(['catalog-reference']))).toEqual(
      Exit.fail(new UnknownModule({ domain: 'catalog-reference' })),
    );
  });

  it('refuses no module at all', () => {
    expect(Effect.runSyncExit(modulesOf([]))).toEqual(
      Exit.fail(new InvalidOnboarding({ field: 'domains' })),
    );
  });
});

describe('OnboardOrganizationUC', () => {
  it('writes the shop, its modules and its admin, trimmed', () => {
    const w = world({});
    const exit = Effect.runSyncExit(
      w.provide(
        OnboardOrganizationUC.run({
          payload,
          admitAdmin,
          newId: () => 'org-new',
        }),
      ),
    );
    expect(exit).toEqual(
      Exit.succeed({
        organizationId: 'org-new',
        adminUserId: 'user-ana@clavo.gt',
        invitee: { email: 'ana@clavo.gt', displayName: 'Ana' },
      }),
    );
    expect(w.onboarded).toEqual([
      {
        organizationId: 'org-new',
        name: 'Ferretería El Clavo',
        slug: 'el-clavo',
        domains: [CATALOG, STOCK],
        admin: { userId: 'user-ana@clavo.gt', fullName: 'Ana' },
      },
    ]);
  });

  it('mints an id when none is given', () => {
    const w = world({});
    const result = Effect.runSync(
      w.provide(OnboardOrganizationUC.run({ payload, admitAdmin })),
    );
    expect(result.organizationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [{ name: '  ' }, 'name'],
    [{ slug: 'El Clavo' }, 'slug'],
    [{ slug: 'a'.repeat(49) }, 'slug'],
    [{ adminEmail: 'not-an-address' }, 'adminEmail'],
  ] as const)('refuses %o before registering anybody', (change, field) => {
    const w = world({});
    admitted.length = 0;
    const exit = Effect.runSyncExit(
      w.provide(
        OnboardOrganizationUC.run({
          payload: { ...payload, ...change },
          admitAdmin,
        }),
      ),
    );
    expect(exit).toEqual(Exit.fail(new InvalidOnboarding({ field })));
    expect(admitted).toEqual([]);
    expect(w.onboarded).toEqual([]);
  });

  it('refuses a slug taken before registering anybody', () => {
    const w = world({ slugFree: false });
    admitted.length = 0;
    const exit = Effect.runSyncExit(
      w.provide(OnboardOrganizationUC.run({ payload, admitAdmin })),
    );
    expect(exit).toEqual(Exit.fail(new SlugTaken({ slug: 'el-clavo' })));
    expect(admitted).toEqual([]);
  });
});

describe('SetEntitlementsUC', () => {
  it('writes the modules and ends every member session', () => {
    const w = world({ members: ['user-a', 'user-b'] });
    const exit = Effect.runSyncExit(
      w.provide(
        SetEntitlementsUC.run({
          organizationId: 'org-1',
          payload: { domains: [STOCK] },
        }),
      ),
    );
    expect(exit).toEqual(Exit.succeed({ domains: [STOCK] }));
    expect(w.domains).toEqual([[STOCK]]);
    expect(w.revoked).toEqual(['user-a', 'user-b']);
  });

  it('takes a member with no session as nothing to end', () => {
    const w = world({ members: ['user-a'], revokeMissing: true });
    const exit = Effect.runSyncExit(
      w.provide(
        SetEntitlementsUC.run({
          organizationId: 'org-1',
          payload: { domains: [STOCK] },
        }),
      ),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
  });
});

describe('SuspendOrganizationUC and ReinstateOrganizationUC', () => {
  it('suspends with the reason and ends every member session', () => {
    const w = world({ members: ['user-a'] });
    const exit = Effect.runSyncExit(
      w.provide(
        SuspendOrganizationUC.run({
          organizationId: 'org-1',
          payload: { reason: ' unpaid ' },
        }),
      ),
    );
    expect(exit).toEqual(Exit.succeed({ status: 'suspended' }));
    expect(w.moves).toEqual([['suspend', 'unpaid']]);
    expect(w.revoked).toEqual(['user-a']);
  });

  it('refuses a suspension with no reason', () => {
    const w = world({});
    const exit = Effect.runSyncExit(
      w.provide(
        SuspendOrganizationUC.run({
          organizationId: 'org-1',
          payload: { reason: ' ' },
        }),
      ),
    );
    expect(exit).toEqual(Exit.fail(new InvalidOnboarding({ field: 'reason' })));
    expect(w.moves).toEqual([]);
  });

  it('reinstates and ends every member session', () => {
    const w = world({ members: ['user-a'] });
    const exit = Effect.runSyncExit(
      w.provide(ReinstateOrganizationUC.run({ organizationId: 'org-1' })),
    );
    expect(exit).toEqual(Exit.succeed({ status: 'active' }));
    expect(w.moves).toEqual([['reinstate', '']]);
    expect(w.revoked).toEqual(['user-a']);
  });
});

describe('InviteAdminUC', () => {
  const invite = (w: ReturnType<typeof world>, email = 'Bo@Clavo.GT') =>
    Effect.runSyncExit(
      w.provide(
        InviteAdminUC.run({
          organizationId: 'org-1',
          payload: { email, displayName: ' Bo ' },
          admitAdmin,
        }),
      ),
    );

  it('admits the invitee and makes them a member', () => {
    const w = world({});
    expect(invite(w)).toEqual(
      Exit.succeed({
        adminUserId: 'user-bo@clavo.gt',
        membership: 'added',
        invitee: { email: 'bo@clavo.gt', displayName: 'Bo' },
      }),
    );
    expect(w.admins).toEqual(['user-bo@clavo.gt']);
  });

  it('refuses an address that is not one', () => {
    const w = world({});
    expect(invite(w, 'nope')).toEqual(
      Exit.fail(new InvalidOnboarding({ field: 'adminEmail' })),
    );
  });

  it('registers nobody into a suspended shop', () => {
    const w = world({ standing: 'suspended' });
    admitted.length = 0;
    expect(invite(w)).toEqual(
      Exit.fail(
        new OrganizationNotTransitionable({
          organizationId: 'org-1',
          standing: 'suspended',
          transition: 'invite-admin',
        }),
      ),
    );
    expect(admitted).toEqual([]);
  });

  it('answers NotFound for an organization that does not exist', () => {
    expect(invite(world({ standing: 'missing' }))).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('InviteStaffUC', () => {
  // No default: a default parameter would swallow an explicit `undefined`.
  const invite = (
    w: ReturnType<typeof world>,
    activeOrganizationId: string | undefined,
  ) =>
    Effect.runSyncExit(
      w.provide(
        InviteStaffUC.run({
          organizationId: 'org-1',
          activeOrganizationId,
          payload: {
            email: ' Grace@Clavo.GT ',
            displayName: ' Grace ',
            roleIds: ['role-cashier'],
          },
          admitStaff: admitAdmin,
        }),
      ),
    );

  it('admits the invitee into the admin’s own shop, naming the membership', () => {
    const w = world({});
    expect(invite(w, 'org-1')).toEqual(
      Exit.succeed({
        staffUserId: 'user-grace@clavo.gt',
        membership: 'added',
        membershipId: 'membership-user-grace@clavo.gt',
        invitee: { email: 'grace@clavo.gt', displayName: 'Grace' },
      }),
    );
    expect(w.admissions).toEqual(['invite-staff']);
  });

  it('answers another shop as missing, admitting nobody', () => {
    const w = world({});
    expect(invite(w, 'org-2')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
    expect(invite(w, undefined)).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
    expect(w.admins).toEqual([]);
  });

  it('refuses a suspended shop, naming the invitation', () => {
    const w = world({ standing: 'suspended' });
    expect(invite(w, 'org-1')).toEqual(
      Exit.fail(
        new OrganizationNotTransitionable({
          organizationId: 'org-1',
          standing: 'suspended',
          transition: 'invite-staff',
        }),
      ),
    );
  });

  it('derives its permission from its own descriptor', () => {
    expect(INVITE_STAFF).toBe('party-management:organization:invite-staff');
  });
});
