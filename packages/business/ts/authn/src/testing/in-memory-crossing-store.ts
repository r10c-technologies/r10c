import { NotFound } from '@entifix/core';
import { isClosedOrganization } from '@r10c/business-ts-party-contracts';
import { Effect } from 'effect';

import { CrossingAlreadyOpen } from '../errors';
import type {
  CrossingOpening,
  CrossingStoreTag,
  OpenCrossing,
} from '../repository/crossing-store';
import type { CrossingEnding } from '../values/crossing';
import type { CrossingShops } from './crossing-store.contract';

interface Held extends CrossingOpening {
  sessionId?: string;
  status: 'open' | 'ended';
  endedAt?: Date;
  endedBy?: CrossingEnding;
}

/**
 * A {@link CrossingStoreTag} over a map, for use-case specs. `close` suspends a
 * shop as party-management's lifecycle would; `crossings` is what was written.
 */
export const makeInMemoryCrossingStore = (world: CrossingShops) => {
  const shops = new Map(world.shops.map(shop => [shop.id, { ...shop }]));
  const crossings = new Map<string, Held>();

  const endOne = (held: Held, endedBy: CrossingEnding, at: Date) => {
    held.status = 'ended';
    held.endedAt = at;
    held.endedBy = endedBy;
    return held.sessionId === undefined
      ? { id: held.id }
      : { id: held.id, sessionId: held.sessionId };
  };

  const store: CrossingStoreTag['Service'] = {
    standing: organizationId =>
      Effect.suspend(() => {
        const shop = shops.get(organizationId);
        return shop === undefined
          ? Effect.fail(new NotFound({ entity: 'organization' }))
          : Effect.succeed({
              open: !isClosedOrganization(shop.status),
              entitlements: shop.domains,
            });
      }),
    record: opening =>
      Array.from(crossings.values()).some(
        held => held.fromSessionId === opening.fromSessionId,
      )
        ? Effect.fail(new CrossingAlreadyOpen())
        : Effect.sync(() => {
            crossings.set(opening.id, { ...opening, status: 'open' });
          }),
    attach: (crossingId, sessionId) =>
      Effect.sync(() => {
        const held = crossings.get(crossingId);
        if (held !== undefined) held.sessionId = sessionId;
      }),
    end: (crossingId, endedBy, at) =>
      Effect.sync((): OpenCrossing | undefined => {
        const held = crossings.get(crossingId);
        return held?.status === 'open' ? endOne(held, endedBy, at) : undefined;
      }),
    isLive: (crossingId, now) =>
      Effect.sync(() => {
        const held = crossings.get(crossingId);
        return (
          held?.status === 'open' &&
          held.endsAt.getTime() > now.getTime() &&
          !isClosedOrganization(
            shops.get(held.organizationId)?.status ?? 'archived',
          )
        );
      }),
    endInto: (organizationId, endedBy, at) =>
      Effect.sync(() =>
        Array.from(crossings.values())
          .filter(
            held =>
              held.organizationId === organizationId && held.status === 'open',
          )
          .map(held => endOne(held, endedBy, at)),
      ),
    expireDue: now =>
      Effect.sync(() => {
        const due = Array.from(crossings.values()).filter(
          held =>
            held.status === 'open' && held.endsAt.getTime() <= now.getTime(),
        );
        for (const held of due) endOne(held, 'expiry', held.endsAt);
        return due.length;
      }),
  };

  return {
    store,
    crossings,
    close: (organizationId: string) => {
      // A spec closes a shop it named in the world; any other is a typo.
      (shops.get(organizationId) as { status: string }).status = 'suspended';
    },
  };
};
