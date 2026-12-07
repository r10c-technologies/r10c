import type { EnumTone } from '@entifix/core';

/**
 * Where a vendor payout is in its life.
 *
 * A run writes a positive payout `pending` — owed until an operator records
 * the transfer that paid it, `disbursed` — and a payout of nothing or less
 * `carried`: a claw-back the vendor owes the platform, never paid out. The
 * vendor's next run nets every carried payout into its own and marks them
 * `netted`, so the debt is settled out of what the platform would otherwise
 * pay (ADR 0058 §9).
 */
export const VendorPayoutStatuses = [
  'pending',
  'disbursed',
  'carried',
  'netted',
] as const;

export type VendorPayoutStatus = (typeof VendorPayoutStatuses)[number];

/** Owed reads as a warning until paid; a carried debt reads as one too. */
export const VendorPayoutStatusTones = {
  pending: 'warning',
  disbursed: 'success',
  carried: 'danger',
} as const satisfies Readonly<Partial<Record<VendorPayoutStatus, EnumTone>>>;

/** The status a freshly computed payout of `amount` is written in. */
export const payoutStatusFor = (amount: number): VendorPayoutStatus =>
  amount > 0 ? 'pending' : 'carried';

/**
 * A run's status once its payouts are written or one is paid: `paid` when
 * nothing in it is still owed, `calculated` while anything is `pending`.
 */
export const runStatusFor = (
  statuses: Iterable<string | undefined>,
): 'calculated' | 'paid' =>
  Array.from(statuses).includes('pending') ? 'calculated' : 'paid';
