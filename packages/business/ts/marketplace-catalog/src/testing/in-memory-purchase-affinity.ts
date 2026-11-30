import { Effect } from 'effect';

import {
  type AffinityClaim,
  pairsOf,
  type PurchaseAffinity,
} from '../ports/purchase-affinity';

type OrderState = 'placed' | 'paid' | 'counted' | 'cancelled';

interface OrderLines {
  readonly vendorId: string;
  readonly offeringIds: readonly string[];
}

/**
 * A {@link PurchaseAffinity} held in memory, for a shell spec. It claims each
 * message once and keeps one record per order, as the store must; it runs one
 * fold at a time, so it proves nothing about concurrency (ADR 0063).
 */
export const makeInMemoryPurchaseAffinity = (): PurchaseAffinity & {
  readonly counts: ReadonlyMap<string, number>;
} => {
  const claims = new Set<string>();
  const orders = new Map<string, OrderState>();
  const lines = new Map<string, OrderLines>();
  const counts = new Map<string, number>();
  const claimed = (claim: AffinityClaim) => {
    const key = `${claim.consumer}/${claim.eventId}`;
    if (claims.has(key)) return true;
    claims.add(key);
    return false;
  };
  const move = (orderId: string, by: number) => {
    const { vendorId, offeringIds } = lines.get(orderId) as OrderLines;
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
        if (state === 'placed' || state === 'counted')
          return 'duplicate' as const;
        lines.set(order.orderId, {
          vendorId: order.vendorId,
          offeringIds: order.offeringIds,
        });
        if (state === 'paid') {
          orders.set(order.orderId, 'counted');
          move(order.orderId, 1);
          return 'counted' as const;
        }
        orders.set(order.orderId, 'placed');
        return 'recorded' as const;
      }),
    paid: (claim, orderId) =>
      Effect.sync(() => {
        if (claimed(claim)) return 'duplicate' as const;
        const state = orders.get(orderId);
        if (state === 'cancelled') return 'cancelledFirst' as const;
        if (state === 'paid' || state === 'counted')
          return 'duplicate' as const;
        if (state === undefined) {
          orders.set(orderId, 'paid');
          return 'awaitingLines' as const;
        }
        orders.set(orderId, 'counted');
        move(orderId, 1);
        return 'counted' as const;
      }),
    cancelled: (claim, orderId) =>
      Effect.sync(() => {
        if (claimed(claim)) return 'duplicate' as const;
        const state = orders.get(orderId);
        if (state === 'cancelled') return 'duplicate' as const;
        orders.set(orderId, 'cancelled');
        if (state !== 'counted') return 'tombstoned' as const;
        move(orderId, -1);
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
