import { CATALOG_PUBLISHED } from '@r10c/business-ts-catalog-contracts';
import { Effect } from 'effect';

import type { PublishedCatalogSubject } from './published-catalog.contract';

/**
 * A published catalog held in memory, for the specs of whatever consumes the
 * port. It runs `describePublishedCatalogContract`, so it keeps a stamp per
 * offering and orders on it the way the Mongo projection does.
 */
export const makeInMemoryPublishedCatalog = (): PublishedCatalogSubject => {
  const stamps = new Map<string, number>();
  /** Each listed offering's seller and standing. */
  const listed = new Map<string, { vendorId: string; suspended: boolean }>();

  return {
    catalog: {
      apply: (eventName, publication, _vocabulary, vendorSuspended = false) =>
        Effect.sync(() => {
          const moment = new Date(publication.publishedAt).getTime();
          if (moment < (stamps.get(publication.offeringId) ?? 0)) {
            return 'stale';
          }
          stamps.set(publication.offeringId, moment);
          if (eventName === CATALOG_PUBLISHED) {
            listed.set(publication.offeringId, {
              vendorId: publication.vendorId,
              suspended: vendorSuspended,
            });
          } else {
            listed.delete(publication.offeringId);
          }
          return 'applied';
        }),
      markVendor: (vendorId, suspended) =>
        Effect.sync(() => {
          for (const record of listed.values()) {
            if (record.vendorId === vendorId) record.suspended = suspended;
          }
        }),
    },
    isListed: offeringId => Promise.resolve(listed.has(offeringId)),
    isSuspended: offeringId =>
      Promise.resolve(listed.get(offeringId)?.suspended),
  };
};
