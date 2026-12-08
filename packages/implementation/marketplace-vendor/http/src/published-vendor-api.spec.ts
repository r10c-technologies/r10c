import { PublishedVendorsTag } from '@r10c/business-ts-marketplace-vendor';
import { makeInMemoryPublishedVendors } from '@r10c/business-ts-marketplace-vendor/testing';
import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  publishedVendorApi,
  SERVING,
  suspendedVendorEndpoints,
} from './published-vendor-api.js';

describe('the published-vendor declaration', () => {
  it('serves the sellers’ names to anyone, never a suspended one, and writes nothing', () => {
    expect(publishedVendorApi.key).toBe('published-vendor');
    expect(publishedVendorApi.options).toEqual({
      verbs: ['list', 'get'],
      guard: { kind: 'public' },
      where: SERVING,
    });
    expect(SERVING.values).toEqual([
      { property: 'suspended', operator: 'eq', value: false },
    ]);
  });

  it('answers which sellers are suspended, ids only, to anyone', async () => {
    const subject = makeInMemoryPublishedVendors();
    await Effect.runPromise(
      subject.vendors.apply({
        organizationId: 'acme',
        displayName: 'Acme',
        announcedAt: '2026-12-08T10:00:00.000Z',
        acceptsCod: false,
        holdsStock: true,
        acceptsLink: false,
        sampleStore: false,
        suspended: true,
      } as never),
    );
    const run = <A, E>(effect: Effect.Effect<A, E, PublishedVendorsTag>) =>
      Effect.runPromiseExit(
        Effect.provideService(effect, PublishedVendorsTag, subject.vendors),
      );
    const [suspended] = suspendedVendorEndpoints;

    expect(suspended.descriptor.guard).toEqual({ kind: 'public' });
    const answered = await run(
      suspended.handler({ query: { ids: 'acme,initech,' } } as never),
    );
    const none = await run(suspended.handler({ query: {} } as never));
    expect(Exit.isSuccess(answered) && answered.value).toEqual({
      ids: ['acme'],
    });
    expect(Exit.isSuccess(none) && none.value).toEqual({ ids: [] });
  });
});
