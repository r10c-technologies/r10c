import type { Permission } from '@entifix/authz';
import type { RequestPrincipal } from '@entifix/business';
import { UpstreamUnavailable } from '@entifix/core';
import { PrincipalGrantsTag } from '@entifix/service-shell';
import { Effect, Exit } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { httpMemberGrantsLookup, memberGrantsLayer } from './member-grants.js';

const SELL = 'sales-management:sales-channel:sell' as Permission;

const STAFF: RequestPrincipal = {
  subject: 'u-1',
  sessionId: 's-1',
  attributes: {},
  userId: 'u-1',
  roles: ['staff'],
  organizationId: 'org-1',
  partyId: 'p-1',
};

const resolverWith = (
  answers: ReadonlyArray<
    Effect.Effect<readonly Permission[], UpstreamUnavailable>
  >,
) => {
  const calls: string[] = [];
  let next = 0;
  const layer = memberGrantsLayer(
    (organizationId, partyId) =>
      Effect.suspend(() => {
        calls.push(`${organizationId}/${partyId}`);
        const answer = answers[next] ?? answers[answers.length - 1];
        next += 1;
        return answer as Effect.Effect<
          readonly Permission[],
          UpstreamUnavailable
        >;
      }),
    '1 minute',
  );
  const resolveAll = (principals: readonly RequestPrincipal[]) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const resolve = yield* PrincipalGrantsTag;
        const out: (readonly Permission[])[] = [];
        for (const principal of principals) out.push(yield* resolve(principal));
        return out;
      }).pipe(Effect.provide(layer)),
    );
  return { calls, resolveAll };
};

describe('memberGrantsLayer (ADR 0098)', () => {
  it('resolves a member once per shop and party, and remembers it', async () => {
    const { calls, resolveAll } = resolverWith([Effect.succeed([SELL])]);
    expect(await resolveAll([STAFF, STAFF])).toEqual([[SELL], [SELL]]);
    expect(calls).toEqual(['org-1/p-1']);
  });

  it('asks nothing for a buyer, or a caller outside a shop', async () => {
    const { calls, resolveAll } = resolverWith([Effect.succeed([SELL])]);
    expect(
      await resolveAll([
        { ...STAFF, roles: ['buyer'] },
        { ...STAFF, organizationId: undefined },
        { ...STAFF, partyId: undefined },
      ]),
    ).toEqual([[], [], []]);
    expect(calls).toEqual([]);
  });

  it('grants nothing when the lookup fails, and asks again next time', async () => {
    const { calls, resolveAll } = resolverWith([
      Effect.fail(new UpstreamUnavailable({ upstream: 'auth-service' })),
      Effect.succeed([SELL]),
    ]);
    expect(await resolveAll([STAFF, STAFF])).toEqual([[], [SELL]]);
    expect(calls).toHaveLength(2);
  });
});

describe('httpMemberGrantsLookup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const answering = (response: Response) => {
    const fetch = vi.fn(async () => response);
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('asks auth-service with the fleet token, and keeps the names it answers', async () => {
    const fetch = answering(
      new Response(JSON.stringify({ permissions: [SELL, 7] }), { status: 200 }),
    );
    expect(
      await Effect.runPromise(
        httpMemberGrantsLookup('http://auth:3102/', 2_000)('org-1', 'p 1'),
      ),
    ).toEqual([SELL]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'http://auth:3102/api/member-grants?organizationId=org-1&partyId=p+1',
    );
    expect(init.headers).toHaveProperty('x-service-token');
  });

  it('answers nothing for a body with no list', async () => {
    answering(new Response('{}', { status: 200 }));
    expect(
      await Effect.runPromise(
        httpMemberGrantsLookup('http://auth', 2_000)('o', 'p'),
      ),
    ).toEqual([]);
  });

  it('fails unavailable on a refusal or no answer', async () => {
    answering(new Response('', { status: 401 }));
    expect(
      await Effect.runPromiseExit(
        httpMemberGrantsLookup('http://auth', 2_000)('o', 'p'),
      ),
    ).toEqual(Exit.fail(new UpstreamUnavailable({ upstream: 'auth-service' })));
  });

  it('abandons a lookup auth-service does not answer in time', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason);
            });
          }),
      ),
    );
    expect(
      await Effect.runPromiseExit(
        httpMemberGrantsLookup('http://auth', 20)('o', 'p'),
      ),
    ).toEqual(Exit.fail(new UpstreamUnavailable({ upstream: 'auth-service' })));
  });
});
