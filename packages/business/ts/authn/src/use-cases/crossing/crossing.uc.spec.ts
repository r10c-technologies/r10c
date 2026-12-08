import {
  type SessionData,
  type SessionLifetimeSeconds,
  type SessionRecord,
  SessionStoreTag,
} from '@entifix/business';
import { describeEntityUseCases, NotFound } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { Crossing } from '../../entities/crossing/index.js';
import {
  CrossingMaxMinutesTag,
  CrossingStoreTag,
  IdTokenStoreTag,
  ProviderSessionIndexTag,
  SessionScopeResolverTag,
} from '../../repository/index.js';
import {
  makeInMemoryCrossingStore,
  makeInMemoryIdTokenStore,
  makeInMemoryProviderSessionIndex,
  makeInMemorySessionScopeResolver,
} from '../../testing/index.js';
import {
  ACT_CROSSING,
  ActCrossingUC,
  CROSSING_RETURN_ATTRIBUTE,
  CrossingCallerTag,
  END_CROSSING,
  endCrossingsInto,
  EndCrossingUC,
  expireCrossings,
  OPEN_CROSSING,
  OpenCrossingUC,
  READ_CROSSING,
  stillScoped,
} from './crossing.uc.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The operator's own session, and whatever the verbs mint after it. */
const makeSessions = (
  overrides: Partial<SessionRecord> = {},
  ceiling = 8 * HOUR,
) => {
  const records = new Map<string, SessionRecord>();
  const lifetimes = new Map<string, SessionLifetimeSeconds>();
  let next = 0;
  records.set('s-ada', {
    sessionId: 's-ada',
    userId: 'u-ada',
    subject: 'u-ada',
    roles: ['super-admin'],
    attributes: { locale: 'es', displayName: 'Ada Lovelace' },
    partyRole: 'operator',
    partyId: 'p-ada',
    entitlements: [],
    device: { deviceId: 'd-1', browser: 'Firefox' },
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    absoluteExpiresAt: new Date(Date.now() + ceiling).toISOString(),
    ...overrides,
  });
  const store = SessionStoreTag.of({
    create: (data: SessionData, lifetime: SessionLifetimeSeconds) =>
      Effect.sync(() => {
        next += 1;
        const sessionId = `s-${next}`;
        records.set(sessionId, {
          ...data,
          sessionId,
          createdAt: new Date().toISOString(),
          expiresAt: new Date().toISOString(),
          absoluteExpiresAt: new Date(
            Date.now() + lifetime.absoluteTtlSeconds * 1000,
          ).toISOString(),
        });
        lifetimes.set(sessionId, lifetime);
        return sessionId;
      }),
    read: sessionId =>
      records.has(sessionId)
        ? Effect.succeed(records.get(sessionId) as SessionRecord)
        : Effect.fail(new NotFound({ entity: 'session' })),
    touch: () => Effect.void,
    listForUser: () => Effect.succeed([...records.values()]),
    revoke: sessionId =>
      records.delete(sessionId)
        ? Effect.void
        : Effect.fail(new NotFound({ entity: 'session' })),
    revokeAllForUser: () => Effect.void,
    revokeAllForUserExcept: () => Effect.void,
  });
  return { store, records, lifetimes };
};

const SHOPS = {
  shops: [
    { id: 'org-hardware', status: 'active', domains: ['catalog', 'stock'] },
    { id: 'org-closed', status: 'suspended', domains: ['catalog'] },
  ],
};

const world = (
  overrides: Partial<SessionRecord> = {},
  options: { ceiling?: number; maxMinutes?: number } = {},
) => {
  const sessions = makeSessions(overrides, options.ceiling);
  const crossings = makeInMemoryCrossingStore(SHOPS);
  const idTokens = makeInMemoryIdTokenStore();
  const providerSessions = makeInMemoryProviderSessionIndex();
  const resolver = makeInMemorySessionScopeResolver({
    individuals: [{ id: 'p-ada', userId: 'u-ada' }],
    memberships: [],
    roles: [{ partyId: 'p-ada', role: 'operator' }],
    entitlements: [],
    organizations: [],
  });
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | SessionStoreTag
      | SessionScopeResolverTag
      | IdTokenStoreTag
      | ProviderSessionIndexTag
      | CrossingStoreTag
      | CrossingMaxMinutesTag
      | CrossingCallerTag
    >,
    sessionId = 's-ada',
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(CrossingCallerTag, { sessionId }),
        Effect.provideService(SessionStoreTag, sessions.store),
        Effect.provideService(SessionScopeResolverTag, resolver),
        Effect.provideService(IdTokenStoreTag, idTokens),
        Effect.provideService(ProviderSessionIndexTag, providerSessions),
        Effect.provideService(CrossingStoreTag, crossings.store),
        Effect.provideService(CrossingMaxMinutesTag, options.maxMinutes ?? 60),
      ),
    );
  return { sessions, crossings, idTokens, run };
};

const asking = (minutes = 30, organizationId = 'org-hardware') => ({
  payload: { organizationId, reason: '  help with an import ', minutes },
  newId: () => 'c-1',
});

describe('OpenCrossingUC', () => {
  it('records the crossing, then opens a read session into the shop', async () => {
    const { run, sessions, crossings } = world();

    const opened = await run(OpenCrossingUC.run(asking()));

    expect(opened.crossingId).toBe('c-1');
    expect(sessions.records.has('s-ada')).toBe(false);
    expect(opened.session).toMatchObject({
      userId: 'u-ada',
      roles: ['super-admin'],
      activeOrganizationId: 'org-hardware',
      partyRole: 'operator',
      partyId: 'p-ada',
      entitlements: ['catalog', 'stock'],
      attributes: {
        locale: 'es',
        displayName: 'Ada Lovelace',
        acting: { id: 'c-1', mode: 'read' },
      },
    });
    expect(opened.session.attributes[CROSSING_RETURN_ATTRIBUTE]).toBeDefined();
    expect(crossings.crossings.get('c-1')).toMatchObject({
      operatorUserId: 'u-ada',
      operatorName: 'Ada Lovelace',
      reason: 'help with an import',
      mode: 'read',
      status: 'open',
      sessionId: opened.session.sessionId,
    });
    expect(sessions.lifetimes.get(opened.session.sessionId)).toEqual({
      idleTtlSeconds: 30 * 60,
      absoluteTtlSeconds: 30 * 60,
    });
  });

  it('names the operator by their id when their session has no name', async () => {
    const { run, crossings } = world({ attributes: {} });

    await run(OpenCrossingUC.run(asking()));

    expect(crossings.crossings.get('c-1')?.operatorName).toBe('u-ada');
  });

  it('never outlasts the operator’s own session', async () => {
    const { run, sessions } = world({}, { ceiling: 10 * MINUTE });

    const opened = await run(OpenCrossingUC.run(asking(60)));

    const lifetime = sessions.lifetimes.get(opened.session.sessionId);
    expect(lifetime?.absoluteTtlSeconds).toBeLessThanOrEqual(10 * 60);
  });

  it('opens an act crossing with its own verb', async () => {
    const { run } = world();

    const opened = await run(ActCrossingUC.run(asking()));

    expect(opened.session.attributes['acting']).toMatchObject({ mode: 'act' });
  });

  it.each([
    ['no reason', { reason: '   ' }, 'InvalidCrossing'],
    ['a fraction of a minute', { minutes: 1.5 }, 'InvalidCrossing'],
    ['no time at all', { minutes: 0 }, 'InvalidCrossing'],
    ['more than the platform allows', { minutes: 61 }, 'CrossingTooLong'],
    [
      'a suspended shop',
      { organizationId: 'org-closed' },
      'CrossingShopClosed',
    ],
    ['a shop that does not exist', { organizationId: 'org-none' }, 'NotFound'],
  ])('refuses %s and records nothing', async (_label, change, tag) => {
    const { run, crossings, sessions } = world();

    const failure = await run(
      Effect.flip(
        OpenCrossingUC.run({
          payload: { ...asking().payload, ...change },
        }),
      ),
    );

    expect(failure._tag).toBe(tag);
    expect(crossings.crossings.size).toBe(0);
    expect(sessions.records.has('s-ada')).toBe(true);
  });

  it.each([
    ['a vendor', { partyRole: 'vendor' }],
    ['a session acting for an organization', { activeOrganizationId: 'org-a' }],
    [
      'a session already crossing',
      { attributes: { acting: { id: 'c-0', mode: 'read', endsAt: 1 } } },
    ],
  ])('refuses to open from %s', async (_label, overrides) => {
    const { run } = world(overrides);

    const failure = await run(Effect.flip(OpenCrossingUC.run(asking())));

    expect(failure._tag).toBe('CrossingNotFromOperator');
  });

  it('mints a random id when none is given', async () => {
    const { run } = world();

    const opened = await run(OpenCrossingUC.run({ payload: asking().payload }));
    const acted = await run(
      ActCrossingUC.run({ payload: asking().payload }),
      opened.session.sessionId,
    ).catch(failure => failure as Error);

    expect(opened.crossingId).toMatch(/^[0-9a-f-]{36}$/);
    // A second crossing from inside the first is refused before any id.
    expect(String(acted)).toContain('operator session');
  });
});

describe('EndCrossingUC', () => {
  it('stamps the crossing and gives the operator their own session back', async () => {
    const { run, sessions, crossings } = world();
    const opened = await run(OpenCrossingUC.run(asking()));

    const back = await run(EndCrossingUC.run(), opened.session.sessionId);

    expect(sessions.records.has(opened.session.sessionId)).toBe(false);
    expect(back.activeOrganizationId).toBeUndefined();
    expect(back.partyRole).toBe('operator');
    expect(back.attributes).toEqual({
      locale: 'es',
      displayName: 'Ada Lovelace',
    });
    expect(crossings.crossings.get('c-1')).toMatchObject({
      status: 'ended',
      endedBy: 'operator',
    });
    // The operator's own ceiling, not what was left of the crossing.
    expect(
      sessions.lifetimes.get(back.sessionId)?.absoluteTtlSeconds,
    ).toBeGreaterThan(60 * 60);
  });

  it('still gives the session back when the sweep ended the crossing first', async () => {
    const { run, crossings } = world();
    const opened = await run(OpenCrossingUC.run(asking(5)));
    await run(expireCrossings(new Date(Date.now() + HOUR)));

    const back = await run(EndCrossingUC.run(), opened.session.sessionId);

    expect(back.activeOrganizationId).toBeUndefined();
    expect(crossings.crossings.get('c-1')?.endedBy).toBe('expiry');
  });

  it('falls back to what is left when the ceiling was not kept', async () => {
    const { run, sessions } = world({
      attributes: {
        acting: { id: 'c-9', mode: 'read', endsAt: 1 },
        [CROSSING_RETURN_ATTRIBUTE]: 'not a date',
      },
    });

    const back = await run(EndCrossingUC.run());

    expect(back.attributes).toEqual({});
    expect(
      sessions.lifetimes.get(back.sessionId)?.absoluteTtlSeconds,
    ).toBeGreaterThan(0);
  });

  it('refuses a session that is not a crossing', async () => {
    const { run } = world();

    const failure = await run(Effect.flip(EndCrossingUC.run()));

    expect(failure._tag).toBe('NotCrossing');
  });
});

describe('endCrossingsInto', () => {
  it('ends the shop’s open crossings and revokes their sessions', async () => {
    const { run, sessions } = world();
    const opened = await run(OpenCrossingUC.run(asking()));

    const ended = await run(endCrossingsInto('org-hardware', 'suspension'));

    expect(ended).toBe(1);
    expect(sessions.records.has(opened.session.sessionId)).toBe(false);
  });

  it('lets a session already gone, and a crossing never attached, go', async () => {
    const { run, crossings, sessions } = world();
    const opened = await run(OpenCrossingUC.run(asking()));
    sessions.records.delete(opened.session.sessionId);
    crossings.crossings.set('c-2', {
      ...crossings.crossings.get('c-1')!,
      id: 'c-2',
      sessionId: undefined,
    });

    expect(await run(endCrossingsInto('org-hardware', 'suspension'))).toBe(2);
  });
});

describe('expireCrossings', () => {
  it('closes the crossings past their end', async () => {
    const { run } = world();
    await run(OpenCrossingUC.run(asking(5)));

    expect(await run(expireCrossings(new Date(Date.now() + HOUR)))).toBe(1);
  });
});

describe('stillScoped', () => {
  it('holds an acting session while its crossing is live, and not after', async () => {
    const { run, sessions } = world();
    const { session } = await run(OpenCrossingUC.run(asking()));

    expect(await run(stillScoped(session, 'org-hardware'))).toBe(true);

    await run(EndCrossingUC.run(), session.sessionId);
    expect(await run(stillScoped(session, 'org-hardware'))).toBe(false);
    expect(sessions.records.has(session.sessionId)).toBe(false);
  });

  it('holds an ordinary session only while it is a member', async () => {
    const { run, sessions } = world();
    const own = sessions.records.get('s-ada') as SessionRecord;

    expect(await run(stillScoped(own, 'org-hardware'))).toBe(false);
  });
});

describe('the crossing verbs', () => {
  it('derive one permission each, and none needs a record', () => {
    expect([OPEN_CROSSING, ACT_CROSSING, END_CROSSING, READ_CROSSING]).toEqual([
      'authn:crossing:open',
      'authn:crossing:act',
      'authn:crossing:end',
      'authn:crossing:read',
    ]);
    expect(
      describeEntityUseCases(Crossing).map(({ key, binding }) => [
        key,
        binding,
      ]),
    ).toEqual([
      ['open', 'unbound'],
      ['act', 'unbound'],
      ['end', 'unbound'],
    ]);
  });
});
