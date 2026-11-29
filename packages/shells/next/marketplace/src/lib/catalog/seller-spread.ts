/**
 * A strip's cards taken one seller at a time: each seller's first, then each
 * seller's second, in the order the read answered. A home whose newest four
 * came from one store, as the three-store demo's did (#789), opens on that
 * store alone; spread, it opens on every seller with something to show.
 *
 * The read asks for more than the strip shows so there is a choice to make;
 * fewer sellers than cards fill the rest from those there are.
 */
export const spreadAcrossSellers = <T extends { readonly vendorId: string }>(
  items: readonly T[],
  size: number,
): T[] => {
  const bySeller = new Map<string, T[]>();
  for (const item of items) {
    bySeller.set(item.vendorId, [...(bySeller.get(item.vendorId) ?? []), item]);
  }
  const queues: T[][] = [];
  bySeller.forEach(queue => queues.push(queue));
  const spread: T[] = [];
  for (let round = 0; spread.length < size; round += 1) {
    const taken = queues.flatMap(queue =>
      queue[round] === undefined ? [] : [queue[round] as T],
    );
    if (taken.length === 0) break;
    spread.push(...taken.slice(0, size - spread.length));
  }
  return spread;
};
