import type { EnumTone } from '@entifix/core';

/**
 * What moved a customer's balance (ADR 0088 §3). The ledger is append-only,
 * so every correction is a movement of its own kind rather than an edit:
 *
 * - `charge` — a sale on account; the balance goes up, within the limit.
 * - `charge-reversal` — a charge undone because the checkout that made it
 *   compensated before its commit point; nothing was sold.
 * - `payment` — money the customer paid on account at the counter.
 *
 * No kind undoes a sale that was made: a counter sale closes `fulfilled` in
 * its own flow and is never cancelled, so a credit for one would be a return,
 * which is a feature of its own (ADR 0088 §7).
 */
export const AccountMovementKinds = [
  'charge',
  'charge-reversal',
  'payment',
] as const;

export type AccountMovementKind = (typeof AccountMovementKinds)[number];

/** A debit raises what the customer owes; everything else lowers it. */
export const isDebit = (kind: AccountMovementKind): boolean =>
  kind === 'charge';

export const AccountMovementKindTones = {
  charge: 'warning',
  payment: 'success',
} as const satisfies Readonly<Partial<Record<AccountMovementKind, EnumTone>>>;
