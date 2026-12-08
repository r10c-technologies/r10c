import { defineEntityApi } from '@entifix/business';
import {
  defineEndpoint,
  entityKey,
  type FilterGroup,
  implement,
} from '@entifix/core';
import {
  PublishedVendor,
  PublishedVendorsTag,
} from '@r10c/business-ts-marketplace-vendor';
import { Effect, Schema } from 'effect';

/** Sellers who are selling: the only ones the storefront reads. */
export const SERVING: FilterGroup<PublishedVendor> = {
  operator: 'and',
  values: [{ property: 'suspended', operator: 'eq', value: false }],
};

/**
 * `/api/published-vendor` — the sellers' names the storefront renders beside
 * each offering: a projection, written only by the projector. **Public**:
 * anonymous storefront traffic reads it, which is why the store is on the
 * platform plane (ADR 0051).
 *
 * ⚠️ **A suspended seller is kept and never served** (ADR 0097), exactly as
 * its offerings are: every read — listed or by id — is within
 * {@link SERVING}, so a seller page for one answers `404` and no filter
 * choice names it, without each reader remembering to drop it.
 */
export const publishedVendorApi = defineEntityApi(
  PublishedVendor,
  entityKey(PublishedVendor, 'published-vendor'),
  { verbs: ['list', 'get'], guard: { kind: 'public' }, where: SERVING },
);

/**
 * `GET /api/suspended-vendor?ids=a,b` — which of these sellers are suspended.
 * **Public**, as the storefront's own `404` on a suspended seller is: it
 * answers ids only, never a reason. The served read above never names a
 * suspended seller, so this is what the checkout's coordinator refuses one
 * by (ADR 0097).
 */
const suspendedEndpoint = defineEndpoint({
  name: 'suspended-vendor',
  method: 'GET',
  path: '/api/suspended-vendor',
  query: { ids: Schema.optionalKey(Schema.String) },
  success: Schema.Struct({ ids: Schema.Array(Schema.String) }),
  errors: [],
  guard: { kind: 'public' },
});

export const suspendedVendorEndpoints = [
  implement(suspendedEndpoint, ({ query }) =>
    Effect.gen(function* () {
      const ids = (query.ids ?? '').split(',').filter(id => id !== '');
      const suspended = yield* (yield* PublishedVendorsTag).suspendedAmong(ids);
      return { ids: [...suspended] };
    }),
  ),
] as const;
