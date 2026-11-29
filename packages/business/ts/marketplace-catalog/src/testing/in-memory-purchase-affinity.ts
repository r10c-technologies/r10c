import { Effect } from 'effect';

import {
  type AffinityClaim,
  pairsOf,
  type PurchaseAffinity,
} from '../ports/purchase-affinity';

/**
 * A {@link PurchaseAffinity} held in memory, for a shell spec. It claims each
 * message once and keeps one record per order, as the store must; it runs one
 * fold at a time, so it proves nothing about concurrency (ADR 0063).
 */
export const makeInMemoryPurchaseAffinity = (): PurchaseAffinity & {
  readonly counts: ReadonlyMap<string, number>;
} => {
  const claims = new Set<string>();
  const orders = new Map<string, 'placed' | 'cancelled'>();
  const counts = new Map<string, number>();
  const claimed = (claim: AffinityClaim) => {
    const key = `${claim.consumer}/${claim.eventId}`;
    if (claims.has(key)) return true;
    claims.add(key);
    return false;
  };
  const move = (
    vendorId: string,
    offeringIds: readonly string[],
    by: number,
  ) => {
    for (const [first, second] of pairsOf(offeringIds))
      for (const key of [
        `${vendorId}/${first}/${second}`,
        `${vendorId}/${second}/${first}`,
      ])
        counts.set(key, (counts.get(key) ?? 0) + by);
  };
  return {
    counts,
    placed: (claim, order) =>
      Effect.sync(() => {
        if (claimed(claim)) return 'duplicate' as const;
        const state = orders.get(order.orderId);
        if (state === 'cancelled') return 'cancelledFirst' as const;
        if (state === 'placed') return 'duplicate' as const;
        orders.set(order.orderId, 'placed');
        move(order.vendorId, order.offeringIds, 1);
        return 'counted' as const;
      }),
    cancelled: (claim, order) =>
      Effect.sync(() => {
        if (claimed(claim)) return 'duplicate' as const;
        const state = orders.get(order.orderId);
        if (state === 'cancelled') return 'duplicate' as const;
        orders.set(order.orderId, 'cancelled');
        if (state === undefined) return 'tombstoned' as const;
        move(order.vendorId, order.offeringIds, -1);
        return 'uncounted' as const;
      }),
    companionsOf: (offeringId, { minOrders, limit }) =>
      Effect.sync(() =>
        Array.from(counts.entries())
          .map(([key, count]) => ({ parts: key.split('/'), count }))
          .filter(
            ({ parts, count }) => parts[1] === offeringId && count >= minOrders,
          )
          .sort((a, b) =>
            b.count === a.count
              ? String(a.parts[2]).localeCompare(String(b.parts[2]))
              : b.count - a.count,
          )
          .slice(0, limit)
          .map(({ parts }) => String(parts[2])),
      ),
  };
};
