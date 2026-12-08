'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud } from '@entifix/next-shell';
import {
  OfferingHold,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';

import { HOLDS_IN_FORCE, MODERATION_SURFACE } from '../moderation-surface';
import { useMarketplaceAdminAdapters } from './marketplace-admin-context';

/**
 * Moderación (ADR 0099): the operator holds a published offering, naming it
 * from the storefront's own listing and saying why, and releases it with the
 * record's verb. Everything else on a hold is the server's — its name, its
 * seller, who and when — so the form asks for the offering and the reason
 * alone, and the list shows the rest.
 */
export const offeringHoldCrud: EntityCrud<OfferingHold> = makeEntityCrud(
  OfferingHold,
  {
    useAdapters: useMarketplaceAdminAdapters,
    basePath: MODERATION_SURFACE.basePath,
    catalogKey: MODERATION_SURFACE.entityKey,
    repository: 'offeringHoldRest',
    write: 'offeringHoldWriter',
    initialFiltering: HOLDS_IN_FORCE,
    hiddenFields: [
      'id',
      'offeringName',
      'vendorId',
      'status',
      'heldAt',
      'heldBy',
      'releasedAt',
      'releasedBy',
    ],
    metadata: 'referenceMetadata',
    useCases: 'offeringHoldUseCases',
    // The picker reads the storefront's listing, which already leaves out
    // what is held: what it offers is exactly what may be held.
    links: [
      {
        field: 'offeringId',
        entityConstructor: PublishedOffering,
        repository: 'publishedOfferingRest',
        labelProperty: 'name',
        searchProperty: 'name',
      },
    ],
  },
);

export const OfferingHoldListClientPage = offeringHoldCrud.ListPage;
export const OfferingHoldSingleViewClientPage = offeringHoldCrud.SingleViewPage;
