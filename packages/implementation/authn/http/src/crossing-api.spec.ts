import {
  type EntityApiContext,
  type SessionData,
  type SessionLifetimeSeconds,
  type SessionRecord,
  SessionStoreTag,
  type TokenClaims,
  TokenServiceTag,
} from '@entifix/business';
import { NotFound } from '@entifix/core';
import {
  AccessTokenLifetimeTag,
  CrossingMaxMinutesTag,
  CrossingStoreTag,
  IdTokenStoreTag,
  ProviderSessionIndexTag,
  secondsUntil,
  SessionScopeResolverTag,
} from '@r10c/business-ts-authn';
import {
  makeInMemoryCrossingStore,
  makeInMemoryIdTokenStore,
  makeInMemoryProviderSessionIndex,
  makeInMemorySessionScopeResolver,
} from '@r10c/business-ts-authn/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { crossingApi } from './crossing-api.js';
import { claimsOf } from './session-answer.js';

const [open, act, end] = crossingApi.options.useCases;

const HOUR = 3_600_000;

const world = () => {
  const records = new Map<string, SessionRecord>();
  let next = 0;
  records.set('s-ada', {
    sessionId: 's-ada',
    userId: 'u-ada',
    subject: 'u-ada',
    roles: ['super-admin'],
    attributes: { displayName: 'Ada Lovelace' },
    partyRole: 'operator',
    partyId: 'p-ada',
    entitlements: [],
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    absoluteExpiresAt: new Date(Date.now() + 8 * HOUR).toISOString(),
  });
  const sessions = SessionStoreTag.of({
    create: (data: SessionData, lifetime: SessionLifetimeSeconds) =>
      Effect.sync(() => {
        next += 1;
        const sessionId = `s-${String(next)}`;
        records.set(sessionId, {
          ...data,
          sessionId,
          createdAt: new Date().toISOString(),
          expiresAt: new Date().toISOString(),
          absoluteExpiresAt: new Date(
            Date.now() + lifetime.absoluteTtlSeconds * 1000,
          ).toISOString(),
        });
        return sessionId;
      }),
    read: sessionId =>
      records.has(sessionId)
        ? Effect.succeed(records.get(sessionId) as SessionRecord)
        : Effect.fail(new NotFound({ entity: 'session' })),
    touch: () => Effect.void,
    listForUser: () => Effect.succeed([...records.values()]),
    revoke: sessionId => Effect.sync(() => void records.delete(sessionId)),
    revokeAllForUser: () => Effect.void,
    revokeAllForUserExcept: () => Effect.void,
  });
  const crossings = makeInMemoryCrossingStore({
    shops: [{ id: 'org-1', status: 'active', domains: ['stock-management'] }],
  });
  const signed: TokenClaims[] = [];
  const layer = Layer.mergeAll(
    Layer.succeed(SessionStoreTag, sessions),
    Layer.succeed(CrossingStoreTag, crossings.store),
    Layer.succeed(CrossingMaxMinutesTag, 60),
    Layer.succeed(AccessTokenLifetimeTag, { seconds: 300 }),
    Layer.succeed(TokenServiceTag, {
      sign: (claims: TokenClaims) =>
        Effect.sync(() => {
          signed.push(claims);
          return `token-${claims.sessionId}`;
        }),
      verify: () => Effect.die('unused'),
    }),
    Layer.succeed(
      SessionScopeResolverTag,
      makeInMemorySessionScopeResolver({
        individuals: [{ id: 'p-ada', userId: 'u-ada' }],
        memberships: [],
        roles: [],
        entitlements: [],
        organizations: [],
      }),
    ),
    Layer.succeed(IdTokenStoreTag, makeInMemoryIdTokenStore()),
    Layer.succeed(ProviderSessionIndexTag, makeInMemoryProviderSessionIndex()),
  );
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      Effect.result(
        Effect.provide(effect, layer as never),
      ) as unknown as Effect.Effect<
        { _tag: string; success?: unknown; failure?: unknown },
        never,
        never
      >,
    );
  return { run, records, signed, crossings };
};

const asCaller = (sessionId: string) =>
  ({ principal: { sessionId } }) as unknown as EntityApiContext;

const OPENING = { organizationId: 'org-1', reason: 'Ticket 42', minutes: 30 };

describe('the crossing verbs (ADR 0012)', () => {
  it('opens a read-only crossing, answered in the sign-in’s shape and marked', async () => {
    const { run, signed, records } = world();

    const answer = await run(
      open.handler({ payload: OPENING }, asCaller('s-ada')),
    );

    expect(answer.success).toMatchObject({
      accessToken: 'token-s-1',
      sessionId: 's-1',
      expiresIn: 300,
      principal: { organizationId: 'org-1', partyRole: 'operator' },
    });
    expect(signed[0]?.acting).toMatchObject({ mode: 'read' });
    expect(records.has('s-ada')).toBe(false);
  });

  it('opens a crossing that may write, under its own verb', async () => {
    const { run, signed } = world();

    await run(act.handler({ payload: OPENING }, asCaller('s-ada')));

    expect(signed[0]?.acting).toMatchObject({ mode: 'act' });
  });

  it('refuses a body it cannot read by the member it lacks', async () => {
    const { run } = world();

    const answer = await run(
      open.handler({ payload: 'not a body' }, asCaller('s-ada')),
    );

    expect(answer.failure).toMatchObject({ code: 'invalidCrossing' });
  });

  it('ends the crossing and gives the operator their own scope back', async () => {
    const { run, signed, crossings } = world();
    const opened = await run(
      open.handler({ payload: OPENING }, asCaller('s-ada')),
    );
    const { sessionId, crossingId } = opened.success as {
      sessionId: string;
      crossingId: string;
    };

    const back = await run(end.handler({}, asCaller(sessionId)));

    expect(back.success).toMatchObject({ sessionId: 's-2' });
    expect(
      (back.success as { principal: { organizationId?: string } }).principal
        .organizationId,
    ).toBeUndefined();
    expect(signed.at(-1)?.acting).toBeUndefined();
    expect(crossings.crossings.get(crossingId)?.status).toBe('ended');
  });
});

describe('a session’s claims', () => {
  it('carry no acting mark for an ordinary session, and never a negative life', () => {
    const record = {
      sessionId: 's-1',
      userId: 'u-1',
      subject: 'u-1',
      roles: [],
      attributes: {},
      entitlements: [],
      createdAt: '',
      expiresAt: '',
      absoluteExpiresAt: new Date(Date.now() - HOUR).toISOString(),
    } as SessionRecord;

    expect('acting' in claimsOf(record)).toBe(false);
    expect(secondsUntil(record.absoluteExpiresAt, 0)).toBe(0);
  });
});
