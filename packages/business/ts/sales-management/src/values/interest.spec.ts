import { describe, expect, it } from 'vitest';

import { overdueOf } from './aging.js';
import {
  closedPeriods,
  interestFor,
  interestMovementId,
  MAX_CATCH_UP_MONTHS,
  periodEnd,
  periodOf,
} from './interest.js';

const at = (iso: string) => new Date(iso);

describe('interest arithmetic (ADR 0091 §3)', () => {
  it('names a month in UTC and dates its close at the next month’s start', () => {
    expect(periodOf(at('2026-12-31T23:59:59Z'))).toBe('2026-12');
    expect(periodOf(at('2026-02-01T00:00:00Z'))).toBe('2026-02');
    expect(periodEnd('2026-12').toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('lists the months closed by a date, catching up at most a year', () => {
    expect(closedPeriods(at('2026-10-15Z'), at('2026-12-02Z'))).toEqual([
      '2026-10',
      '2026-11',
    ]);
    expect(closedPeriods(at('2026-12-01Z'), at('2026-12-02Z'))).toEqual([]);
    const long = closedPeriods(at('2024-01-10Z'), at('2026-12-02Z'));
    expect(long).toHaveLength(MAX_CATCH_UP_MONTHS);
    expect(long.at(-1)).toBe('2026-11');
  });

  it('rounds a month’s interest half up, and charges none on nothing', () => {
    expect(interestFor(10_000, 150)).toBe(150);
    expect(interestFor(3_333, 150)).toBe(50);
    expect(interestFor(3_300, 150)).toBe(50);
    expect(interestFor(3_299, 150)).toBe(49);
    expect(interestFor(0, 150)).toBe(0);
    expect(interestFor(10_000, 0)).toBe(0);
  });

  it('derives one movement id per customer per month', () => {
    expect(interestMovementId('k-1', '2026-11')).toBe('k-1:interest:2026-11');
  });
});

describe('overdueOf (ADR 0091 §2)', () => {
  const line = (
    kind: 'charge' | 'payment' | 'interest' | 'interest-waiver',
    amount: number,
    iso: string,
  ) => ({ kind, amount, recordedAt: at(iso) });

  it('counts what of each debit is open past its terms, oldest settled first', () => {
    const movements = [
      line('charge', 4_000, '2026-09-01Z'),
      line('charge', 3_000, '2026-11-20Z'),
      line('payment', -1_000, '2026-11-25Z'),
    ];
    // Due 1 October; the payment settled the oldest first.
    expect(overdueOf(movements, 30, at('2026-12-01Z'))).toBe(3_000);
    // Neither due yet under 120 days' terms.
    expect(overdueOf(movements, 120, at('2026-12-01Z'))).toBe(0);
  });

  it('ignores what was dated after the moment measured', () => {
    const movements = [
      line('charge', 4_000, '2026-09-01Z'),
      line('payment', -4_000, '2026-11-05Z'),
    ];
    expect(overdueOf(movements, 30, at('2026-11-01Z'))).toBe(4_000);
    expect(overdueOf(movements, 30, at('2026-12-01Z'))).toBe(0);
  });

  it('lets a waiver settle interest like a payment', () => {
    const movements = [
      line('interest', 60, '2026-10-01Z'),
      line('interest-waiver', -60, '2026-11-02Z'),
    ];
    expect(overdueOf(movements, 0, at('2026-12-01Z'))).toBe(0);
  });
});
