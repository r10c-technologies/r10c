import { defineEntityApi } from '@entifix/business';
import { entityKey, type FilterGroup } from '@entifix/core';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';

/**
 * Offerings on sale: their seller is selling and the operator holds none of
 * them. The only ones the storefront reads.
 */
export const SELLING: FilterGroup<PublishedOffering> = {
  operator: 'and',
  values: [
    { property: 'vendorSuspended', operator: 'eq', value: false },
    { property: 'operatorHeld', operator: 'eq', value: false },
  ],
};

/**
 * `/api/published-offering` — the published catalog the storefront browses: a
 * projection, written only by the projector, so there is nothing here to
 * write. **Public**, with the counts beside each filter choice at `$facets`
 * as public as the listing they describe: anonymous storefront traffic reads
 * both, which is why the store is on the platform plane (ADR 0051). Only a
 * `filterable` member can be counted.
 *
 * ⚠️ **A suspended seller's offerings are kept and never shown** (ADR 0097):
 * the projection holds them for when the seller is reinstated, and every
 * read — listed, by id, counted — is within {@link SELLING}, for every caller,
 * anonymous ones included. A product page for one answers `404`. An
 * offering the operator holds is kept and hidden the same way (ADR 0099).
 */
export const publishedOfferingApi = defineEntityApi(
  PublishedOffering,
  entityKey(PublishedOffering, 'published-offering'),
  {
    verbs: ['list', 'get'],
    guard: { kind: 'public' },
    facets: true,
    where: SELLING,
  },
);
