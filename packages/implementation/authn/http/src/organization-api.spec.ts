import {
  type EntityApiContext,
  RequestPrincipalTag,
  SessionStoreTag,
} from '@entifix/business';
import { NotFound, Unavailable } from '@entifix/core';
import {
  OrganizationEntitlementTag,
  RoleAssignmentsTag,
} from '@r10c/business-ts-access-management';
import {
  AccountRepositoryTag,
  CrossingStoreTag,
  ProviderDirectoryTag,
  ProviderUnavailable,
} from '@r10c/business-ts-authn';
import {
  crossingOpening,
  makeInMemoryAccountRepository,
  makeInMemoryCrossingStore,
  makeInMemoryProviderDirectory,
} from '@r10c/business-ts-authn/testing';
import {
  type FiscalIdentity,
  InvalidFiscalIdentity,
  InviteeHoldsAnotherRole,
  OrganizationFiscalIdentityTag,
  OrganizationLifecycleTag,
  OrganizationPaymentLinkAcceptanceTag,
  OrganizationWhatsappNumberTag,
  type ShopMember,
} from '@r10c/business-ts-party-management';
import { Effect, Exit, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { organizationApi, organizationEndpoints } from './organization-api.js';

const [
  setFiscalIdentity,
  setPaymentLinkAcceptance,
  setWhatsappNumber,
  onboard,
  setEntitlements,
  suspend,
  reinstate,
  inviteAdmin,
  inviteStaff,
] = organizationApi.options.useCases;
const [
  readEntitlement,
  readShopEntitlement,
  readFiscalIdentity,
  readPaymentLinkAcceptance,
  readWhatsappNumber,
] = organizationEndpoints;

const FISCAL: FiscalIdentity = {
  taxId: '10000003',
  legalName: 'Demo Vendor, S.A.',
  taxRegime: 'general',
  establishmentCode: '1',
};

const store = () => {
  const rows = new Map<string, FiscalIdentity | undefined>([
    ['org-1', FISCAL],
    ['org-2', undefined],
  ]);
  return {
    rows,
    port: {
      get: (id: string) =>
        rows.has(id)
          ? Effect.succeed(rows.get(id))
          : Effect.fail(new NotFound({ entity: 'organization' })),
      set: (id: string, identity: FiscalIdentity) =>
        Effect.sync(() => {
          rows.set(id, identity);
        }),
    },
  };
};

const context = (organizationId: string | undefined) =>
  ({ principal: { organizationId } }) as unknown as EntityApiContext;

describe('set-fiscal-identity', () => {
  it('writes the active organization its own identity', async () => {
    const { rows, port } = store();
    const exit = await Effect.runPromiseExit(
      setFiscalIdentity
        .handler(
          {
            params: { id: 'org-1' },
            payload: { ...FISCAL, taxRegime: 'simplified' },
          },
          context('org-1'),
        )
        .pipe(Effect.provideService(OrganizationFiscalIdentityTag, port)),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(rows.get('org-1')?.taxRegime).toBe('simplified');
  });

  it('refuses another organization, and an invalid identity', async () => {
    const { port } = store();
    const run = (id: string, payload: unknown, active?: string) =>
      Effect.runPromiseExit(
        setFiscalIdentity
          .handler({ params: { id }, payload }, context(active))
          .pipe(Effect.provideService(OrganizationFiscalIdentityTag, port)),
      );
    expect(await run('org-2', FISCAL, 'org-1')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
    expect(await run('org-1', { ...FISCAL, taxId: '1' }, 'org-1')).toEqual(
      Exit.fail(new InvalidFiscalIdentity({ field: 'taxId' })),
    );
  });
});

describe('GET fiscal-identity', () => {
  const read = (id: string, organizationId: string) =>
    Effect.runPromiseExit(
      readFiscalIdentity.handler({ params: { id } } as never).pipe(
        Effect.provideService(OrganizationFiscalIdentityTag, store().port),
        Effect.provideService(RequestPrincipalTag, {
          organizationId,
        } as never),
      ) as Effect.Effect<unknown, unknown>,
    );

  it('answers the caller its own organization, null while it has none', async () => {
    expect(await read('org-1', 'org-1')).toEqual(
      Exit.succeed({ id: 'org-1', fiscal: FISCAL }),
    );
    expect(await read('org-2', 'org-2')).toEqual(
      Exit.succeed({ id: 'org-2', fiscal: null }),
    );
  });

  it('answers NotFound for any organization but the active one', async () => {
    expect(await read('org-1', 'org-2')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

const acceptanceStore = () => {
  const rows = new Map<string, boolean>([['org-1', false]]);
  return {
    rows,
    port: {
      get: (id: string) =>
        rows.has(id)
          ? Effect.succeed(rows.get(id) === true)
          : Effect.fail(new NotFound({ entity: 'organization' })),
      set: (id: string, accepts: boolean) =>
        Effect.sync(() => {
          rows.set(id, accepts);
        }),
    },
  };
};

describe('set-payment-link-acceptance', () => {
  it('writes the active organization its own choice, and refuses another', async () => {
    const { rows, port } = acceptanceStore();
    const run = (id: string, active: string) =>
      Effect.runPromiseExit(
        setPaymentLinkAcceptance
          .handler(
            { params: { id }, payload: { accepts: true } },
            context(active),
          )
          .pipe(
            Effect.provideService(OrganizationPaymentLinkAcceptanceTag, port),
          ),
      );
    expect(await run('org-1', 'org-1')).toEqual(
      Exit.succeed({ accepts: true }),
    );
    expect(rows.get('org-1')).toBe(true);
    expect(await run('org-2', 'org-1')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('GET payment-link-acceptance', () => {
  const read = (id: string, organizationId: string) =>
    Effect.runPromiseExit(
      readPaymentLinkAcceptance.handler({ params: { id } } as never).pipe(
        Effect.provideService(
          OrganizationPaymentLinkAcceptanceTag,
          acceptanceStore().port,
        ),
        Effect.provideService(RequestPrincipalTag, {
          organizationId,
        } as never),
      ) as Effect.Effect<unknown, unknown>,
    );

  it('answers the caller its own organization’s choice', async () => {
    expect(await read('org-1', 'org-1')).toEqual(
      Exit.succeed({ id: 'org-1', accepts: false }),
    );
  });

  it('answers NotFound for any organization but the active one', async () => {
    expect(await read('org-1', 'org-2')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

const numberStore = () => {
  const rows = new Map<string, string>([['org-1', '+50255550000']]);
  return {
    rows,
    port: {
      get: (id: string) => Effect.succeed(rows.get(id) ?? ''),
      set: (id: string, number: string) =>
        Effect.sync(() => {
          rows.set(id, number);
        }),
    },
  };
};

describe('set-whatsapp-number', () => {
  it('writes the active organization its own number, and refuses another', async () => {
    const { rows, port } = numberStore();
    const run = (id: string, active: string) =>
      Effect.runPromiseExit(
        setWhatsappNumber
          .handler(
            { params: { id }, payload: { number: '5555-1234' } },
            context(active),
          )
          .pipe(Effect.provideService(OrganizationWhatsappNumberTag, port)),
      );
    expect(await run('org-1', 'org-1')).toEqual(
      Exit.succeed({ number: '+50255551234' }),
    );
    expect(rows.get('org-1')).toBe('+50255551234');
    expect(await run('org-2', 'org-1')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('GET whatsapp-number', () => {
  const read = (id: string, organizationId: string) =>
    Effect.runPromiseExit(
      readWhatsappNumber.handler({ params: { id } } as never).pipe(
        Effect.provideService(
          OrganizationWhatsappNumberTag,
          numberStore().port,
        ),
        Effect.provideService(RequestPrincipalTag, {
          organizationId,
        } as never),
      ) as Effect.Effect<unknown, unknown>,
    );

  it('answers the caller its own organization’s number', async () => {
    expect(await read('org-1', 'org-1')).toEqual(
      Exit.succeed({ id: 'org-1', number: '+50255550000' }),
    );
  });

  it('answers NotFound for any organization but the active one', async () => {
    expect(await read('org-1', 'org-2')).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('GET entitlement (ADR 0096)', () => {
  const read = (organizationId: string | undefined) =>
    Effect.runPromiseExit(
      readEntitlement.handler({} as never).pipe(
        Effect.provideService(OrganizationEntitlementTag, {
          domainsOf: () => Effect.succeed(['stock-management']),
        }),
        Effect.provideService(RequestPrincipalTag, {
          organizationId,
        } as never),
      ) as Effect.Effect<unknown, unknown>,
    );

  it('answers the caller its own organization’s modules, read now', async () => {
    expect(await read('org-1')).toEqual(
      Exit.succeed({ organizationId: 'org-1', domains: ['stock-management'] }),
    );
  });

  it('answers NotFound to a session acting for no organization', async () => {
    expect(await read(undefined)).toEqual(
      Exit.fail(new NotFound({ entity: 'organization' })),
    );
  });
});

describe('the operator’s verbs (ADR 0097)', () => {
  const world = (
    options: { readonly inviteFails?: boolean; readonly staff?: string } = {},
  ) => {
    const accounts = makeInMemoryAccountRepository();
    const directory = makeInMemoryProviderDirectory();
    const admins: { organizationId: string; admin: ShopMember }[] = [];
    const revoked: string[] = [];
    const crossings = makeInMemoryCrossingStore({
      shops: [{ id: 'org-9', status: 'active', domains: ['catalog'] }],
    });
    const lifecycle = {
      slugFree: () => Effect.succeed(true),
      standing: () => Effect.succeed('active' as const),
      onboard: (onboarding: { organizationId: string; admin: ShopMember }) =>
        Effect.sync(() => {
          admins.push(onboarding);
        }),
      setDomains: () => Effect.succeed(['user-x']),
      transition: () => Effect.succeed(['user-x']),
      addMember: (organizationId: string, admin: ShopMember) =>
        Effect.sync(() => {
          const already = admins.some(
            each =>
              each.organizationId === organizationId &&
              each.admin.userId === admin.userId,
          );
          admins.push({ organizationId, admin });
          return {
            membership: already
              ? ('already-member' as const)
              : ('added' as const),
            membershipId: `membership-${admin.userId}`,
          };
        }),
    };
    const assigned: { membershipId: string; roleIds: readonly string[] }[] = [];
    const roles = {
      holders: () => Effect.succeed(0),
      ownRoles: (_organizationId: string, roleIds: readonly string[]) =>
        Effect.succeed(roleIds.filter(each => each.startsWith('r-own'))),
      assign: (
        _organizationId: string,
        membershipId: string,
        roleIds: readonly string[],
      ) =>
        Effect.sync(() => {
          assigned.push({ membershipId, roleIds });
        }),
      permissionsOf: () => Effect.succeed([]),
      setPermissions: () => Effect.void,
      deleteRole: () => Effect.void,
      rolePermissionsOf: () => Effect.succeed([]),
    };
    const layer = Layer.mergeAll(
      Layer.succeed(AccountRepositoryTag, accounts),
      Layer.succeed(
        ProviderDirectoryTag,
        options.inviteFails === true
          ? {
              ...directory,
              invite: () =>
                Effect.fail(new Unavailable({ dependency: 'zitadel' })),
            }
          : directory,
      ),
      Layer.succeed(OrganizationLifecycleTag, lifecycle as never),
      Layer.succeed(SessionStoreTag, {
        revokeAllForUser: (userId: string) =>
          Effect.sync(() => {
            revoked.push(userId);
          }),
        revoke: (sessionId: string) =>
          Effect.sync(() => {
            revoked.push(sessionId);
          }),
      } as never),
      Layer.succeed(CrossingStoreTag, crossings.store),
      Layer.succeed(RoleAssignmentsTag, roles),
    );
    const run = (effect: Effect.Effect<unknown, unknown, unknown>) =>
      Effect.runPromiseExit(Effect.provide(effect, layer) as never);
    const seedStaff = (role: string, displayName: string | null = 'Staff') =>
      Effect.runPromise(
        accounts.createAccount({
          displayName: displayName ?? undefined,
          identifiers: [{ type: 'email', value: 'ana@example.com' }],
          role: role as never,
        }),
      );
    return {
      accounts,
      directory,
      admins,
      revoked,
      run,
      seedStaff,
      crossings,
      assigned,
    };
  };

  const operator = {
    principal: { roles: ['super-admin'] },
  } as unknown as EntityApiContext;

  const ONBOARDING = {
    name: 'El Clavo',
    slug: 'el-clavo',
    domains: ['stock-management'],
    adminEmail: ' Ana@Example.com ',
    adminDisplayName: 'Ana López',
  };

  it('opens a shop, registers its admin and mails the invitation', async () => {
    const { run, admins, directory, accounts } = world();
    const exit = await run(onboard.handler({ payload: ONBOARDING }, operator));
    expect(Exit.isSuccess(exit)).toBe(true);
    const [opened] = admins;
    expect(opened?.admin.fullName).toBe('Ana López');
    const account = await Effect.runPromise(
      accounts.findByIdentifier('ana@example.com'),
    );
    expect(account?.role).toBe('admin');
    expect(directory.invited).toHaveLength(1);
    expect(exit).toEqual(
      Exit.succeed(expect.objectContaining({ invitation: 'sent' })),
    );
  });

  it('sends nothing to an admin who can already sign in, and still opens the shop', async () => {
    const { run, admins, directory, seedStaff } = world();
    await seedStaff('admin');
    // The provider's first human here; it already set its credentials.
    directory.activate('provider-1');

    const exit = await run(onboard.handler({ payload: ONBOARDING }, operator));

    expect(exit).toEqual(
      Exit.succeed(expect.objectContaining({ invitation: 'already-active' })),
    );
    expect(admins).toHaveLength(1);
    expect(directory.invited).toEqual([]);
  });

  it('adopts an admin who already has an account', async () => {
    const { run, admins, seedStaff } = world();
    const existing = await seedStaff('admin');
    await run(onboard.handler({ payload: ONBOARDING }, operator));
    expect(admins[0]?.admin).toEqual({
      userId: String(existing.id),
      fullName: 'Staff',
    });
  });

  it('names an adopted admin with no display name by the one asked for', async () => {
    const { run, admins, seedStaff } = world();
    await seedStaff('admin', null);
    await run(onboard.handler({ payload: ONBOARDING }, operator));
    expect(admins[0]?.admin.fullName).toBe('Ana López');
  });

  it('refuses an address that belongs to someone with another role', async () => {
    const { run, seedStaff } = world();
    await seedStaff('user');
    expect(
      await run(onboard.handler({ payload: ONBOARDING }, operator)),
    ).toEqual(
      Exit.fail(new InviteeHoldsAnotherRole({ role: 'user', wanted: 'admin' })),
    );
  });

  it('reports an invitation the provider would not send', async () => {
    const { run } = world({ inviteFails: true });
    expect(
      await run(onboard.handler({ payload: ONBOARDING }, operator)),
    ).toEqual(Exit.fail(new ProviderUnavailable()));
  });

  it('invites another admin into an existing shop', async () => {
    const { run, admins, directory } = world();
    const exit = await run(
      inviteAdmin.handler(
        {
          params: { id: 'org-1' },
          payload: { email: 'ana@example.com', displayName: 'Ana' },
        },
        { principal: undefined } as unknown as EntityApiContext,
      ),
    );
    expect(exit).toEqual(Exit.fail(expect.anything()));
    const granted = await run(
      inviteAdmin.handler(
        {
          params: { id: 'org-1' },
          payload: { email: 'ana@example.com', displayName: 'Ana' },
        },
        operator,
      ),
    );
    expect(Exit.isSuccess(granted)).toBe(true);
    expect(admins).toEqual([
      expect.objectContaining({ organizationId: 'org-1' }),
    ]);
    expect(directory.invited).toHaveLength(1);
  });

  describe('invite-staff (ADR 0098)', () => {
    const shopAdmin = {
      principal: { roles: ['admin'], organizationId: 'org-1' },
    } as unknown as EntityApiContext;
    const STAFF = {
      email: ' Grace@Example.com ',
      displayName: 'Grace',
      roleIds: ['r-own-cashier', 'r-own-cashier'],
    };

    it('registers a staff account, assigns the shop’s roles and mails the invitation', async () => {
      const { run, accounts, assigned, directory } = world();
      const exit = await run(
        inviteStaff.handler(
          { params: { id: 'org-1' }, payload: STAFF },
          shopAdmin,
        ),
      );
      expect(exit).toEqual(
        Exit.succeed(
          expect.objectContaining({
            membership: 'added',
            invitation: 'sent',
          }),
        ),
      );
      const account = await Effect.runPromise(
        accounts.findByIdentifier('grace@example.com'),
      );
      expect(account?.role).toBe('staff');
      expect(assigned).toEqual([
        {
          membershipId: `membership-${String(account?.id)}`,
          roleIds: ['r-own-cashier'],
        },
      ]);
      expect(directory.invited).toHaveLength(1);
    });

    it('refuses another shop’s role before registering anybody', async () => {
      const { run, accounts } = world();
      const exit = await run(
        inviteStaff.handler(
          {
            params: { id: 'org-1' },
            payload: { ...STAFF, roleIds: ['r-own-cashier', 'r-theirs'] },
          },
          shopAdmin,
        ),
      );
      expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
        error: { code: 'unknownRole', roleId: 'r-theirs' },
      });
      expect(
        await Effect.runPromise(accounts.findByIdentifier('grace@example.com')),
      ).toBeNull();
    });

    it('keeps the roles of someone already on the staff, sending the mail again', async () => {
      const { run, assigned, directory } = world();
      await run(
        inviteStaff.handler(
          { params: { id: 'org-1' }, payload: STAFF },
          shopAdmin,
        ),
      );
      const again = await run(
        inviteStaff.handler(
          { params: { id: 'org-1' }, payload: { ...STAFF, roleIds: [] } },
          shopAdmin,
        ),
      );
      expect(Exit.isSuccess(again) && again.value).toMatchObject({
        membership: 'already-member',
      });
      expect(assigned).toHaveLength(1);
      expect(directory.invited.length).toBeGreaterThanOrEqual(1);
    });

    it('answers a shop other than the admin’s own as missing', async () => {
      const { run, assigned } = world();
      const exit = await run(
        inviteStaff.handler(
          { params: { id: 'org-2' }, payload: STAFF },
          shopAdmin,
        ),
      );
      expect(exit).toEqual(Exit.fail(new NotFound({ entity: 'organization' })));
      expect(assigned).toEqual([]);
    });

    it('refuses an address whose account is on another rung', async () => {
      const { run, seedStaff } = world();
      await seedStaff('user');
      const exit = await run(
        inviteStaff.handler(
          {
            params: { id: 'org-1' },
            payload: { ...STAFF, email: 'ana@example.com' },
          },
          shopAdmin,
        ),
      );
      expect(exit).toEqual(
        Exit.fail(
          new InviteeHoldsAnotherRole({ role: 'user', wanted: 'staff' }),
        ),
      );
    });
  });

  it('changes modules, suspends and reinstates, signing the members out', async () => {
    const { run, revoked, crossings } = world();
    const at = { params: { id: 'org-9' } };
    // A crossing into the shop, its session attached: a suspension ends it.
    await Effect.runPromise(
      crossings.store.record(crossingOpening('c-1', 'org-9')),
    );
    await Effect.runPromise(crossings.store.attach('c-1', 's-crossing'));
    expect(
      Exit.isSuccess(
        await run(
          setEntitlements.handler({
            ...at,
            payload: { domains: ['stock-management'] },
          }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        await run(suspend.handler({ ...at, payload: { reason: 'unpaid' } })),
      ),
    ).toBe(true);
    expect(Exit.isSuccess(await run(reinstate.handler({ ...at })))).toBe(true);
    expect(revoked).toEqual(['user-x', 'user-x', 's-crossing', 'user-x']);
    expect(crossings.crossings.get('c-1')).toMatchObject({
      status: 'ended',
      endedBy: 'suspension',
    });
  });
});

describe('GET organization/:id/entitlement', () => {
  it('answers any shop’s modules to the operator', async () => {
    expect(
      await Effect.runPromiseExit(
        readShopEntitlement.handler({ params: { id: 'org-9' } } as never).pipe(
          Effect.provideService(OrganizationEntitlementTag, {
            domainsOf: () => Effect.succeed(['stock-management']),
          } as never),
        ) as Effect.Effect<unknown, unknown>,
      ),
    ).toEqual(
      Exit.succeed({ organizationId: 'org-9', domains: ['stock-management'] }),
    );
  });
});
