import { type AccountMovementKind, isDebit } from './account-movement-kind';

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

type LedgerLine = {
  readonly id?: unknown;
  readonly kind: AccountMovementKind;
  readonly amount: number;
  readonly recordedAt: Date;
  readonly reference?: string | undefined;
};

/**
 * The debits still open, each with what is left of it, oldest first. A
 * reversal cancels the charge it names; every payment settles the **oldest**
 * charge still open first, so what is left sums to the balance and a payment
 * on account never leaves an old debt standing beside a cleared new one. An
 * opening balance and a month's interest count like a charge from the day
 * they are dated (ADR 0088 §8, ADR 0091 §3). A return credit or an interest
 * waiver settles like a payment, and credit paid back in cash leaves the pool
 * it came from; what credit is left over is the account's negative balance,
 * not an age (ADR 0089 §6).
 */
const openDebitsOf = (
  movements: ReadonlyArray<LedgerLine>,
): ReadonlyArray<{ readonly at: number; readonly left: number }> => {
  // A reversal cancels the charge it names, never the oldest one: a sale the
  // checkout undid today must not make last quarter's debt look settled.
  const reversed = new Set(
    movements
      .filter(movement => movement.kind === 'charge-reversal')
      .map(movement => movement.reference),
  );
  const ordered = [...movements]
    .filter(movement =>
      movement.kind === 'charge'
        ? !reversed.has(String(movement.id))
        : movement.kind !== 'charge-reversal',
    )
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const open: { at: number; left: number }[] = [];
  let credit = 0;
  for (const movement of ordered) {
    if (movement.kind === 'credit-refund') {
      // Only credit already held can be paid back (the ledger's guard).
      credit -= movement.amount;
    } else if (isDebit(movement.kind)) {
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
  return open;
};

/** What a customer owes, by how old it is (ADR 0088 §6). */
export const agingOf = (
  movements: ReadonlyArray<LedgerLine>,
  asOf: Date,
): Aging => {
  const aging: Record<AgingBucket, number> = {
    current: 0,
    days31to60: 0,
    days61to90: 0,
    over90: 0,
  };
  for (const charge of openDebitsOf(movements))
    aging[bucketOf(asOf.getTime() - charge.at)] += charge.left;
  return aging;
};

/**
 * What is still open past its due date at `asOf` (ADR 0091 §2): every debit
 * falls due `termDays` after it was dated, and only movements dated at or
 * before `asOf` count, so a month's close can be measured after it.
 */
export const overdueOf = (
  movements: ReadonlyArray<LedgerLine>,
  termDays: number,
  asOf: Date,
): number => {
  const until = asOf.getTime();
  let overdue = 0;
  for (const debit of openDebitsOf(
    movements.filter(movement => movement.recordedAt.getTime() <= until),
  ))
    if (debit.at + termDays * DAY < until) overdue += debit.left;
  return overdue;
};
