import type { CarriedPayout } from '../ports/settlement-ports';

/**
 * What a run pays a vendor once their carried debts are taken out of it
 * (ADR 0058 §9): the run's own amount plus every carried payout in the same
 * currency — each negative or nothing — and the ids it netted. A carried
 * payout in another currency stays carried: there is no exchange rate here.
 */
export const netCarried = (
  owed: { readonly amount: number; readonly currency: string },
  carried: readonly CarriedPayout[],
): { readonly amount: number; readonly netted: readonly string[] } => {
  const same = carried.filter(debt => debt.currency === owed.currency);
  return {
    amount: same.reduce((sum, debt) => sum + debt.amount, owed.amount),
    netted: same.map(debt => debt.id),
  };
};
