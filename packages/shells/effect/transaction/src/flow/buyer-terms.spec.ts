import { InMemoryRetryBudgetLayer } from '@entifix/transactions/engine';
import { Effect, Layer } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BuyerTermsTag, httpBuyerTermsLayer } from './buyer-terms.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const calls: Array<{ url: string; init: RequestInit }> = [];

/** Serves `fetch` from a script: `undefined` is a peer that cannot be reached. */
const serve = (answer: () => { status: number; body?: string } | undefined) =>
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answered = answer();
    return answered === undefined
      ? Promise.reject(new Error('refused'))
      : Promise.resolve(
          new Response(answered.body ?? null, { status: answered.status }),
        );
  });

const termsOf = (vendorId: string, partyId: string) =>
  Effect.runPromise(
    Effect.result(
      Effect.flatMap(BuyerTermsTag, terms =>
        terms.termsOf(vendorId, partyId),
      ).pipe(
        Effect.provide(
          httpBuyerTermsLayer({
            baseUrl: 'http://sales',
            crossingToken: 'sales-token',
          }).pipe(
            Layer.provide(
              InMemoryRetryBudgetLayer({
                dials: {
                  backoffBaseMs: 0,
                  backoffCapMs: 0,
                  budgetFloorPerSecond: 1,
                },
              }),
            ),
          ),
        ),
      ),
    ),
  );

describe('httpBuyerTermsLayer', () => {
  it('asks the vendor’s store on the crossing token, naming the vendor and the party', async () => {
    calls.length = 0;
    const terms = { customerId: 'k-1', name: 'Ana', prices: [] };
    serve(() => ({ status: 200, body: JSON.stringify(terms) }));

    const answer = await termsOf('v-1', 'party-ana');
    expect(answer._tag === 'Success' && answer.success).toEqual(terms);
    expect(calls[0]?.url).toBe('http://sales/api/customer-account/terms');
    expect(calls[0]?.init.headers).toMatchObject({
      'x-crossing-token': 'sales-token',
      'x-organization-id': 'v-1',
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      partyId: 'party-ana',
    });
  });

  it('reads a 403 as no link, and anything else unanswered as unavailable', async () => {
    serve(() => ({ status: 403 }));
    const unlinked = await termsOf('v-1', 'p');
    expect(unlinked._tag).toBe('Success');
    expect(unlinked._tag === 'Success' && unlinked.success).toBeUndefined();

    // An empty answer is no terms, never a crash.
    serve(() => ({ status: 200, body: 'null' }));
    const empty = await termsOf('v-1', 'p');
    expect(empty._tag === 'Success' && empty.success).toBeUndefined();

    serve(() => ({ status: 503 }));
    expect((await termsOf('v-1', 'p'))._tag).toBe('Failure');

    serve(() => undefined);
    expect((await termsOf('v-1', 'p'))._tag).toBe('Failure');

    serve(() => ({ status: 200, body: 'not json' }));
    expect((await termsOf('v-1', 'p'))._tag).toBe('Failure');
  });
});
