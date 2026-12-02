/**
 * The arithmetic of interest on an overdue account (ADR 0091 §3): calendar
 * months in UTC, a rate in basis points a month, and one movement per month
 * whose id the month derives — so posting it twice is a replay, never a
 * second charge.
 */

/** Basis points: 150 is 1.5 % a month. */
export const BASIS_POINTS = 10_000;

/** At most this many closed months are caught up in one pass. */
export const MAX_CATCH_UP_MONTHS = 12;

/** `YYYY-MM` of the month `at` falls in, in UTC. */
export const periodOf = (at: Date): string =>
  `${String(at.getUTCFullYear())}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;

/** The first instant after the month closes: where its interest is dated. */
export const periodEnd = (period: string): Date => {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 1));
};

/**
 * Every month that has closed by `asOf`, from the one `from` falls in, oldest
 * first and never more than {@link MAX_CATCH_UP_MONTHS} — the most recent
 * ones, if more have passed. A fleet that was off for a month catches up.
 */
export const closedPeriods = (from: Date, asOf: Date): readonly string[] => {
  const periods: string[] = [];
  let cursor = periodOf(from);
  while (periodEnd(cursor).getTime() <= asOf.getTime()) {
    periods.push(cursor);
    cursor = periodOf(periodEnd(cursor));
  }
  return periods.slice(-MAX_CATCH_UP_MONTHS);
};

/** A month's interest, rounded half up to the minor unit. */
export const interestFor = (overdue: number, ratePerMonth: number): number =>
  overdue <= 0 || ratePerMonth <= 0
    ? 0
    : Math.floor((overdue * ratePerMonth) / BASIS_POINTS + 0.5);

/** The id a month's interest movement takes: one per customer per month. */
export const interestMovementId = (customerId: string, period: string) =>
  `${customerId}:interest:${period}`;
