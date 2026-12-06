import { Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import { OrganizationEntitlementTag } from '@r10c/business-ts-access-management';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

import { ENTITLEMENT_COLLECTION } from './organization-announcements.js';

/**
 * The domains an entitlement row lists. A row whose `domains` is missing or
 * malformed reads as provisioned for nothing rather than for everything: this
 * is a ceiling, so the direction to be wrong in is the narrow one.
 */
export const entitledDomainsOf = (
  row: Readonly<Record<string, unknown>> | null | undefined,
): readonly string[] => {
  const domains = row?.['domains'];
  return Array.isArray(domains)
    ? domains.filter((domain): domain is string => typeof domain === 'string')
    : [];
};

/** The live entitlement read over the `auth` store (ADR 0096). */
export const makeMongoOrganizationEntitlement = (
  db: Db,
): OrganizationEntitlementTag['Service'] => ({
  domainsOf: organizationId =>
    Effect.tryPromise({
      try: () =>
        db.collection(ENTITLEMENT_COLLECTION).findOne({ organizationId }),
      catch: () => new Unavailable({ dependency: 'mongo' }),
    }).pipe(Effect.map(entitledDomainsOf)),
});

export const MongoOrganizationEntitlementLayer = Layer.effect(
  OrganizationEntitlementTag,
  Effect.gen(function* () {
    return makeMongoOrganizationEntitlement(yield* MongoDatabaseTag);
  }),
);
