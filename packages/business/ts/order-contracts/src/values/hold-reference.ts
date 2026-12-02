/**
 * What a checkout names a line's stock hold by: its group and the line's key
 * within its vendor's part — the offering, or a kit's component under it.
 * The checkout states it when it takes the hold, and a seller's adjustment
 * finds the hold again by it from the order alone, which never learns the id
 * stock-service mints (ADR 0092 §4).
 */
export const holdReferenceOf = (groupId: string, lineKey: string): string =>
  `${groupId}:${lineKey}`;
