import { defineEntityApi } from '@entifix/business';
import { entityKey, type FilterGroup } from '@entifix/core';
import { PublishedVendor } from '@r10c/business-ts-marketplace-vendor';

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
