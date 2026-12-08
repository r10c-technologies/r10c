import { permissionForEntity, screenAddress } from '@entifix/authz';
import type { FilterGroup } from '@entifix/core';
import { OfferingHold } from '@r10c/business-ts-marketplace-catalog';

/**
 * The operator's moderation screen (ADR 0099): every hold on a published
 * offering, Operaciones because a hold has a lifecycle — held, then
 * released. A shop's admin reads the same list narrowed to its own holds.
 */
export const MODERATION_SURFACE = {
  entityKey: 'offering-hold',
  basePath: '/moderation',
  icon: '⚑',
  navLabelKey: 'r10c:marketplaceAdmin.nav.moderation',
} as const;

/** What the list opens on: the holds still in force. */
export const HOLDS_IN_FORCE: FilterGroup<OfferingHold> = {
  operator: 'and',
  values: [{ property: 'status', operator: 'eq', value: 'held' }],
};

export const MODERATION_PERMISSION = permissionForEntity(OfferingHold, 'read');

export const moderationAddress = (id?: string): string =>
  screenAddress({
    type: 'operation',
    key: MODERATION_SURFACE.entityKey,
    ...(id === undefined ? {} : { id }),
  });
