import type { AccountMovementKind } from './account-movement-kind';

/** The aging buckets a statement shows, by days since the charge. */
export const AgingBuckets = [
  'current',
  'days31to60',
  'days61to90',
  'over90',
] as const;
export type AgingBucket = (typeof AgingBuckets)[number];

export type Aging = Readonly<Record<AgingBucket, number>>;

const DAY = 86_400_000;

const bucketOf = (ageMs: number): AgingBucket =>
  ageMs <= 30 * DAY
    ? 'current'
    : ageMs <= 60 * DAY
      ? 'days31to60'
      : ageMs <= 90 * DAY
        ? 'days61to90'
        : 'over90';

/**
 * What a customer owes, by how old it is (ADR 0088 §6). A reversal cancels
 * the charge it names; every payment settles the **oldest** charge still open
 * first, so the buckets sum to the balance and a payment on account never
 * leaves an old debt standing beside a cleared new one. An opening balance
 * ages like a charge from the day it arose (ADR 0088 §8).
 */
export const agingOf = (
  movements: ReadonlyArray<{
    readonly id?: unknown;
    readonly kind: AccountMovementKind;
    readonly amount: number;
    readonly recordedAt: Date;
    readonly reference?: string | undefined;
  }>,
  asOf: Date,
): Aging => {
  // A reversal cancels the charge it names, never the oldest one: a sale the
  // checkout undid today must not make last quarter's debt look settled.
  const reversed = new Set(
    movements
      .filter(movement => movement.kind === 'charge-reversal')
      .map(movement => movement.reference),
  );
  const ordered = [...movements]
    .filter(
      movement =>
        movement.kind === 'payment' ||
        movement.kind === 'opening' ||
        (movement.kind === 'charge' && !reversed.has(String(movement.id))),
    )
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const open: { at: number; left: number }[] = [];
  let credit = 0;
  for (const movement of ordered) {
    if (movement.kind !== 'payment') {
      open.push({ at: movement.recordedAt.getTime(), left: movement.amount });
    } else {
      credit += Math.abs(movement.amount);
    }
    for (const charge of open) {
      if (credit === 0) break;
      const settled = Math.min(charge.left, credit);
      charge.left -= settled;
      credit -= settled;
    }
  }
  const aging: Record<AgingBucket, number> = {
    current: 0,
    days31to60: 0,
    days61to90: 0,
    over90: 0,
  };
  for (const charge of open)
    aging[bucketOf(asOf.getTime() - charge.at)] += charge.left;
  return aging;
};
