import type { StoreFailure, TechnicalFailure } from '@entifix/core';
import type { OrganizationAnnouncement } from '@r10c/business-ts-party-contracts';
import { Context, type Effect } from 'effect';

/**
 * The sellers' names the storefront renders, as their projector writes them:
 * one organization's announcement applied, ordered on its `announcedAt`
 * (ADR 0061). An older announcement arriving after a newer one is `stale`
 * and changes nothing.
 */
export interface PublishedVendors {
  readonly apply: (
    announcement: OrganizationAnnouncement,
  ) => Effect.Effect<'applied' | 'stale', StoreFailure>;
  /**
   * Whether the projection holds the seller suspended (ADR 0097) — what the
   * published catalog's records are marked with. A seller nobody announced is
   * not suspended.
   */
  readonly suspended: (
    vendorId: string,
  ) => Effect.Effect<boolean, StoreFailure>;
  /**
   * Which of these sellers the projection holds suspended — the one fact a
   * suspended seller still answers, since the served read never names one
   * (ADR 0097). What the checkout's coordinator refuses a seller by.
   */
  readonly suspendedAmong: (
    vendorIds: readonly string[],
  ) => Effect.Effect<readonly string[], TechnicalFailure>;
}

export class PublishedVendorsTag extends Context.Service<
  PublishedVendorsTag,
  PublishedVendors
>()('PublishedVendorsTag') {}
