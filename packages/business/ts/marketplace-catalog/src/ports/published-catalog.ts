import type { StoreFailure } from '@entifix/core';
import type { CatalogPublication } from '@r10c/business-ts-catalog-contracts';
import { Context, type Effect } from 'effect';

import type { CharacteristicVocabulary } from '../entities/published-offering/project-publication';

/**
 * The published catalog as its projector writes it: one publication or
 * unpublication applied, **ordered on its own `publishedAt`** (ADR 0048).
 *
 * `stale` is a success, not a failure: at-least-once delivery lands old
 * events after new ones, and one that is older than what the projection
 * already knows must change nothing — whether it would have published or
 * deleted. An implementation must make that true under concurrency too, not
 * only in sequence (#357).
 */
export interface PublishedCatalog {
  readonly apply: (
    eventName: string,
    publication: CatalogPublication,
    /** The terms its characteristics name, which decide its facets. */
    vocabulary?: CharacteristicVocabulary,
    /** Whether its seller is suspended, as the vendor projection says now. */
    vendorSuspended?: boolean,
  ) => Effect.Effect<'applied' | 'stale', StoreFailure>;
  /**
   * Marks every offering of one seller suspended or selling (ADR 0097): the
   * vendor projection's word, carried onto the records the public read
   * filters. Idempotent, and ordered by nothing — the shell calls it with
   * what the vendor projection holds after each write to either side.
   */
  readonly markVendor: (
    vendorId: string,
    suspended: boolean,
  ) => Effect.Effect<void, StoreFailure>;
}

export class PublishedCatalogTag extends Context.Service<
  PublishedCatalogTag,
  PublishedCatalog
>()('PublishedCatalogTag') {}
