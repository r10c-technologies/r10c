/** An item's two counters, as stored or as the ledger says they should be. */
export interface StockCounters {
  readonly onHand: number;
  readonly reserved: number;
}

/**
 * An item whose stored counters disagree with its ledger (ADR 0010): `onHand`
 * is the sum of its movements, `reserved` the sum of its live holds, and any
 * difference is a counter some write moved without the ledger — or the ledger
 * without the counter.
 */
export interface StockDrift {
  readonly offeringId: string;
  readonly expected: StockCounters;
  readonly actual: StockCounters;
}

/** Drifts found in one organization's store, each naming it. */
export const inOrganization = (
  organizationId: string,
  drifts: readonly StockDrift[],
): ReadonlyArray<StockDrift & { readonly organizationId: string }> =>
  drifts.map(drift => ({ organizationId, ...drift }));

/**
 * Compare each item's stored counters with what its ledger adds up to. An
 * offering with movements or holds and no item is a drift from zero, and an
 * item with neither is one towards it. Pure: the store reads the three
 * collections, this decides.
 */
export const driftsOf = (
  items: ReadonlyArray<{ readonly offeringId: string } & StockCounters>,
  movements: ReadonlyArray<{
    readonly offeringId: string;
    readonly quantity: number;
  }>,
  holds: ReadonlyArray<{
    readonly offeringId: string;
    readonly quantity: number;
  }>,
): readonly StockDrift[] => {
  const expected = new Map<string, { onHand: number; reserved: number }>();
  const at = (offeringId: string) => {
    const found = expected.get(offeringId) ?? { onHand: 0, reserved: 0 };
    expected.set(offeringId, found);
    return found;
  };
  for (const { offeringId, quantity } of movements) {
    at(offeringId).onHand += quantity;
  }
  for (const { offeringId, quantity } of holds) {
    at(offeringId).reserved += quantity;
  }
  const actual = new Map(
    items.map(({ offeringId, onHand, reserved }) => [
      offeringId,
      { onHand, reserved },
    ]),
  );
  for (const offeringId of actual.keys()) at(offeringId);

  const drifts: StockDrift[] = [];
  expected.forEach((counters, offeringId) => {
    const stored = actual.get(offeringId) ?? { onHand: 0, reserved: 0 };
    if (
      stored.onHand !== counters.onHand ||
      stored.reserved !== counters.reserved
    ) {
      drifts.push({ offeringId, expected: { ...counters }, actual: stored });
    }
  });
  return drifts;
};
