import type { EntityRepositoryTag } from '@entifix/business';
import type { EntityMetadataSource, EntityWriter } from '@entifix/core';
import type { Context } from 'effect/Context';

export interface SalesAdapters {
  salesChannelWriter: EntityWriter;
  salesChannelRest: Context<EntityRepositoryTag>;
  /**
   * The published projection the till prices from, read through the host's
   * marketplace proxy. It is a *different backend* from the one above, which is
   * the whole reason it is a second adapter rather than a second entity on the
   * first: a counter sale sells what the storefront sells, at the price the
   * storefront shows.
   */
  publishedOfferingRest: Context<EntityRepositoryTag>;
  /**
   * What buyers bought with an offering, as marketplace-service learned it from
   * orders (ADR 0087 §5): ids only, most often first, and none when it cannot
   * answer — a till suggestion is a hint, never a step the sale waits on.
   */
  companionsOf: (offeringId: string) => Promise<readonly string[]>;
  /** The served affordance document, through the host's same-origin proxy. */
  metadata: EntityMetadataSource;
}
