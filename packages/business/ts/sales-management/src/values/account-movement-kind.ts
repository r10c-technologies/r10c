import type { EnumTone } from '@entifix/core';

/**
 * What moved a customer's balance (ADR 0088 §3). The ledger is append-only,
 * so every correction is a movement of its own kind rather than an edit:
 *
 * - `charge` — a sale on account; the balance goes up, within the limit.
 * - `charge-reversal` — a charge undone because the checkout that made it
 *   compensated before its commit point; nothing was sold.
 * - `payment` — money the customer paid on account at the counter.
 * - `opening` — what the customer owed before the vendor kept their book
 *   here, imported from a sheet and dated when it arose (ADR 0088 §8). It is
 *   only ever an account's first line, and it may exceed the limit: it records
 *   a debt that already exists, never a sale.
 * - `return-credit` — goods from a sale on account brought back; the return
 *   flow credits their share after its refund (ADR 0089 §5).
 * - `credit-refund` — credit the customer held, paid back to them in cash; it
 *   never takes the balance above zero (ADR 0089 §6).
 * - `interest` — a month's interest on what was overdue at its close, posted
 *   once per month by a derived id and dated at the close (ADR 0091 §3).
 * - `interest-waiver` — interest the vendor forgave; never more than was
 *   charged (ADR 0091 §4).
 *
 * A balance below zero is credit held for the customer — a deposit, from a
 * payment past what was owed or a return worth more than the debt. The next
 * sale on account draws it first, since a charge is bounded by
 * `balance + amount <= creditLimit` (ADR 0089 §6).
 */
export const AccountMovementKinds = [
  'charge',
  'charge-reversal',
  'payment',
  'opening',
  'return-credit',
  'credit-refund',
  'interest',
  'interest-waiver',
] as const;

export type AccountMovementKind = (typeof AccountMovementKinds)[number];

/** A debit raises the balance; everything else lowers it. */
export const isDebit = (kind: AccountMovementKind): boolean =>
  kind === 'charge' ||
  kind === 'opening' ||
  kind === 'credit-refund' ||
  kind === 'interest';

export const AccountMovementKindTones = {
  charge: 'warning',
  payment: 'success',
  opening: 'warning',
  'return-credit': 'success',
  interest: 'danger',
  'interest-waiver': 'success',
} as const satisfies Readonly<Partial<Record<AccountMovementKind, EnumTone>>>;
