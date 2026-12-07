import { EventBusTag, type Subscription } from '@entifix/transactions';
import { PublishedCatalogTag } from '@r10c/business-ts-marketplace-catalog';
import { PublishedVendorsTag } from '@r10c/business-ts-marketplace-vendor';
import { readOrganizationAnnouncement } from '@r10c/business-ts-party-contracts';
import { Effect } from 'effect';

/**
 * Every organization event, on a work queue the marketplace owns: what fills
 * the sellers' names the storefront renders is auth-service announcing its
 * organizations (ADR 0061).
 */
export const vendorSubscription: Subscription = {
  slice: 'marketplace',
  pattern: 'organization.*',
  mode: 'work',
  maxAttempts: 5,
};

export const startProjectingVendors = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  const vendors = yield* PublishedVendorsTag;
  const catalog = yield* PublishedCatalogTag;

  yield* bus.subscribe(vendorSubscription, event =>
    Effect.gen(function* () {
      const announcement = yield* readOrganizationAnnouncement(event.data);
      const outcome = yield* vendors.apply(announcement);
      // Every offering of the seller carries its standing, as the projection
      // holds it after the write — never the announcement's, which may be
      // stale — so the public read can leave a suspended seller's out
      // (ADR 0097). Marked on every delivery: a redelivery after a failed
      // mark is what repairs it.
      yield* catalog.markVendor(
        announcement.organizationId,
        yield* vendors.suspended(announcement.organizationId),
      );
      return outcome;
    }),
  );
});
