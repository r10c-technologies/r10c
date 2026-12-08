import { EntityRepositoryFactoryTag } from '@entifix/business';
import { EventBusTag, type Subscription } from '@entifix/transactions';
import { readCatalogPublication } from '@r10c/business-ts-catalog-contracts';
import { characteristicVocabularyFor } from '@r10c/business-ts-catalog-reference';
import {
  characteristicTermIdsOf,
  PublishedCatalogTag,
} from '@r10c/business-ts-marketplace-catalog';
import { PublishedVendorsTag } from '@r10c/business-ts-marketplace-vendor';
import { Effect } from 'effect';

/**
 * The published catalog's subscription. **One pattern covering both names**,
 * so publications and unpublications share one queue and one order — two
 * subscriptions would deliver independently, which is how a redelivered
 * unpublication overtakes the publication that superseded it.
 *
 * A durable `work` queue filed under the **subscribing** slice: the projection
 * is this slice's system of record for the published catalog, and a broadcast
 * queue would drop whatever was published while the service restarted.
 * `maxAttempts` is a literal because `x-delivery-limit` is immutable once the
 * queue exists.
 */
export const catalogSubscription: Subscription = {
  slice: 'marketplace',
  pattern: 'catalog.*',
  mode: 'work',
  maxAttempts: 5,
};

/**
 * Feed every publication into the projection, which orders them (#357), with
 * the dictionary terms its characteristics name read from this slice's own
 * `catalog-reference` store — the vocabulary that decides which values become
 * facets (ADR 0014). Composed here, because the projection's cell may not
 * read another store.
 */
export const startProjecting = Effect.gen(function* () {
  const bus = yield* EventBusTag;
  const catalog = yield* PublishedCatalogTag;
  const factory = yield* EntityRepositoryFactoryTag;
  const vendors = yield* PublishedVendorsTag;

  yield* bus.subscribe(catalogSubscription, event =>
    Effect.gen(function* () {
      const publication = yield* readCatalogPublication(event.data);
      const vocabulary = yield* characteristicVocabularyFor(
        characteristicTermIdsOf(publication),
      ).pipe(Effect.provideService(EntityRepositoryFactoryTag, factory));
      // The seller's standing is the vendor projection's, read before the
      // write and again after it: a suspension the vendor side marked in
      // between found no record to mark, so this side marks it (ADR 0097).
      const before = yield* vendors.suspended(publication.vendorId);
      // An operator's hold needs neither read: the projection reads it in
      // its own write (ADR 0099).
      const outcome = yield* catalog.apply(
        event.name,
        publication,
        vocabulary,
        before,
      );
      const after = yield* vendors.suspended(publication.vendorId);
      if (after !== before) {
        yield* catalog.markVendor(publication.vendorId, after);
      }
      return outcome;
    }),
  );
});
