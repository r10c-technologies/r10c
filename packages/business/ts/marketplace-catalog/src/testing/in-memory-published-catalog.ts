import { NotFound } from '@entifix/core';
import { CATALOG_PUBLISHED } from '@r10c/business-ts-catalog-contracts';
import { Effect } from 'effect';

import { OfferingHold } from '../entities/offering-hold';
import {
  HoldNotInForce,
  OfferingAlreadyHeld,
  OfferingNotListed,
} from '../failures';
import type { PublishedCatalogSubject } from './published-catalog.contract';

/**
 * A published catalog held in memory, for the specs of whatever consumes the
 * port. It runs `describePublishedCatalogContract`, so it keeps a stamp per
 * offering and orders on it the way the Mongo projection does, and keeps the
 * operator's holds beside it (ADR 0099).
 */
export const makeInMemoryPublishedCatalog = (): PublishedCatalogSubject => {
  const stamps = new Map<string, number>();
  /** Each listed offering's seller, name and standing. */
  const listed = new Map<
    string,
    { vendorId: string; name: string; suspended: boolean; held: boolean }
  >();
  const holds = new Map<string, OfferingHold>();
  const inForce = (offeringId: string) =>
    Array.from(holds.values()).some(
      hold => hold.offeringId === offeringId && hold.status === 'held',
    );
  const mark = (offeringId: string, held: boolean) => {
    const record = listed.get(offeringId);
    if (record !== undefined) record.held = held;
  };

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
              name: publication.name,
              suspended: vendorSuspended,
              held: inForce(publication.offeringId),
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
    holds: {
      hold: ({ offeringId, reason }, { by, at }) =>
        Effect.suspend(
          (): Effect.Effect<
            OfferingHold,
            OfferingNotListed | OfferingAlreadyHeld
          > => {
            const record = listed.get(offeringId);
            if (record === undefined)
              return Effect.fail(new OfferingNotListed({ offeringId }));
            if (inForce(offeringId))
              return Effect.fail(new OfferingAlreadyHeld({ offeringId }));
            const hold = new OfferingHold(offeringId, reason);
            hold.id = `hold-${String(holds.size + 1)}`;
            hold.offeringName = record.name;
            hold.vendorId = record.vendorId;
            hold.heldAt = at;
            hold.heldBy = by;
            holds.set(String(hold.id), hold);
            mark(offeringId, true);
            return Effect.succeed(hold);
          },
        ),
      release: (holdId, { by, at }) =>
        Effect.suspend(
          (): Effect.Effect<OfferingHold, NotFound | HoldNotInForce> => {
            const hold = holds.get(holdId);
            if (hold === undefined)
              return Effect.fail(
                new NotFound({ entity: 'marketplace-catalog:offering-hold' }),
              );
            if (hold.status === 'released')
              return Effect.fail(new HoldNotInForce({ holdId }));
            hold.status = 'released';
            hold.releasedAt = at;
            hold.releasedBy = by;
            mark(hold.offeringId, false);
            return Effect.succeed(hold);
          },
        ),
      heldAmong: offeringIds => Effect.sync(() => offeringIds.filter(inForce)),
    },
    isListed: offeringId => Promise.resolve(listed.has(offeringId)),
    isSuspended: offeringId =>
      Promise.resolve(listed.get(offeringId)?.suspended),
    isMarkedHeld: offeringId => Promise.resolve(listed.get(offeringId)?.held),
  };
};
