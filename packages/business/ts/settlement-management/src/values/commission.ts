import type { PlacedOrderLine } from '@r10c/business-ts-order-contracts';
import { Effect } from 'effect';

import type { Agreement } from '../entities/agreement';
import { MixedCurrencies } from '../failures/settlement-failures';

/** Basis points: 10000 is the whole sale, so 250 is 2.5%. */
const WHOLE_SALE_BASIS_POINTS = 10_000;

/** One vendor's share of one order, priced. */
export interface VendorCommission {
  readonly vendorId: string;
  /** Minor units: this vendor's lines, before the platform's cut. */
  readonly saleAmount: number;
  /** Minor units: what the platform takes. */
  readonly commissionAmount: number;
  readonly currency: string;
}

/**
 * Group an order's lines by the vendor that owes them.
 *
 * A `Map` keyed by vendor rather than a sort, because the fold that follows
 * needs one entry per vendor and a stable order is not one of its requirements —
 * insertion order is the order the lines arrived in, which is the order's own.
 */
const byVendor = (
  lines: readonly PlacedOrderLine[],
): Map<string, PlacedOrderLine[]> => {
  const grouped = new Map<string, PlacedOrderLine[]>();
  for (const line of lines) {
    const existing = grouped.get(line.vendorId);
    if (existing === undefined) {
      grouped.set(line.vendorId, [line]);
    } else {
      existing.push(line);
    }
  }
  return grouped;
};

/**
 * What one vendor's lines came to, and in what currency.
 *
 * ⚠️ **Mixed currencies inside one vendor's lines are refused, not summed.**
 * Adding 500 EUR to 500 GBP produces 1000 of nothing, and the commission taken
 * from that number would be charged against a real vendor. Refusing classifies
 * the message poison, which is loud; summing would be silent and wrong forever.
 *
 * Two vendors on one order using *different* currencies is fine and is not this
 * check: each gets their own entry with their own currency.
 */
const subtotalFor = (
  vendorId: string,
  lines: readonly PlacedOrderLine[],
): Effect.Effect<{ amount: number; currency: string }, MixedCurrencies> => {
  // Never empty: `byVendor` only ever creates a key by pushing a line onto it.
  const [first, ...rest] = lines as readonly [
    PlacedOrderLine,
    ...PlacedOrderLine[],
  ];
  const currency = first.currency;
  // Each line's own total, as placed: never its price times its quantity
  // again (ADR 0082 §6).
  let amount = first.lineTotal;
  for (const line of rest) {
    if (line.currency !== currency) {
      return Effect.fail(
        new MixedCurrencies({
          vendorId,
          currencies: [currency, line.currency],
        }),
      );
    }
    amount += line.lineTotal;
  }
  return Effect.succeed({ amount, currency });
};

/**
 * Price one order's lines against the vendors' agreements.
 *
 * ⚠️ **The rate comes from `agreement.commissionFor(channelType)`, never from
 * indexing the rate map.** `rates[type] || fallback` charges full commission for
 * a channel whose negotiated rate is `0` — and "we take nothing on your own
 * counter" is the entire term the per-channel map exists for. `commissionFor`
 * checks for `undefined` explicitly and is tested on that case (ADR 0024, #94).
 *
 * ⚠️ **One rounding per vendor, on the vendor's subtotal.** Rounding each line
 * and summing gives a different answer, and the entry has to equal the invoice —
 * a statement whose lines do not add up to its total is a statement a vendor
 * disputes. `Math.round` rather than a floor, so the platform is not
 * systematically short by a cent on every sale in the ledger.
 *
 * ⚠️ **A vendor with no agreement is skipped and named**, never charged a
 * guessed rate. There is no default commission in this system; there is a
 * default *within* an agreement. Inventing one would put a commercial term
 * nobody negotiated into a ledger built to be defensible in a dispute.
 *
 * The channel type is the order's, not the line's: one sale comes through one
 * channel, and it is a denormalized copy on the order for exactly this reader.
 */
export const commissionsForOrder = ({
  lines,
  channelType,
  agreements,
}: {
  readonly lines: readonly PlacedOrderLine[];
  readonly channelType?: string;
  /** The agreement in force for each vendor, keyed by `vendorId`. */
  readonly agreements: ReadonlyMap<string, Agreement>;
}): Effect.Effect<
  {
    readonly commissions: readonly VendorCommission[];
    /** Vendors on the order that no agreement covers. */
    readonly unpriced: readonly string[];
  },
  MixedCurrencies
> =>
  Effect.gen(function* () {
    const commissions: VendorCommission[] = [];
    const unpriced: string[] = [];

    for (const [vendorId, vendorLines] of byVendor(lines)) {
      const agreement = agreements.get(vendorId);
      if (agreement === undefined) {
        unpriced.push(vendorId);
        continue;
      }

      const { amount, currency } = yield* subtotalFor(vendorId, vendorLines);
      const basisPoints = agreement.commissionFor(channelType);

      commissions.push({
        vendorId,
        saleAmount: amount,
        commissionAmount: Math.round(
          (amount * basisPoints) / WHOLE_SALE_BASIS_POINTS,
        ),
        currency,
      });
    }

    return { commissions, unpriced };
  });

/**
 * Who holds the money a sale took: the platform, for a card captured at
 * checkout, or the vendor, for cash a courier collected on delivery and handed
 * over (ADR 0070). It decides what a payout does with the line.
 */
export const CollectedBy = ['platform', 'vendor'] as const;
export type CollectedBy = (typeof CollectedBy)[number];

/**
 * The mirror of a sale entry, for a cancelled and refunded order — a share of
 * it when only part of the money went back.
 *
 * ⚠️ **Mirrored from the ledger, never re-priced.** Re-reading the agreement at
 * cancellation time would price the mirror at whatever rate is in force now,
 * and terms re-negotiated since the sale would leave a pair that does not
 * cancel (ADR 0058 §9). A partial refund scales the recorded amounts by the
 * share refunded, rounded to the minor unit (ADR 0069).
 */
export const reversalOf = (
  entry: VendorCommission,
  share = 1,
): VendorCommission => {
  const mirror = (amount: number) => {
    const scaled = Math.round(amount * share);
    return scaled === 0 ? 0 : -scaled;
  };
  return {
    vendorId: entry.vendorId,
    saleAmount: mirror(entry.saleAmount),
    commissionAmount: mirror(entry.commissionAmount),
    currency: entry.currency,
  };
};

/**
 * The mirror of a sale entry for **one return** of part of it (ADR 0089 §4):
 * the reversal of everything returned so far, less the reversal of what was
 * returned before this one. Rounding the difference rather than the share
 * makes the returns of one sale telescope — all of it returned reverses to
 * exactly the sale, however many returns it came back in.
 */
export const returnReversalOf = (
  entry: VendorCommission,
  before: number,
  returned: number,
  captured: number,
): VendorCommission => {
  const through = reversalOf(entry, (before + returned) / captured);
  const earlier = reversalOf(entry, before / captured);
  return {
    vendorId: entry.vendorId,
    saleAmount: through.saleAmount - earlier.saleAmount,
    commissionAmount: through.commissionAmount - earlier.commissionAmount,
    currency: entry.currency,
  };
};

/** One ledger line a payout sums, and a balance reads. */
export interface PayoutEntry {
  readonly saleAmount: number;
  readonly commissionAmount: number;
  readonly currency: string;
  readonly collectedBy?: CollectedBy;
}

/** What one line moves a vendor's payout by. */
const owedFor = (entry: PayoutEntry) =>
  // Cash the vendor already holds is not paid out again: only the cut is owed
  // back, as a debit that may take the payout below zero.
  entry.collectedBy === 'vendor'
    ? -entry.commissionAmount
    : entry.saleAmount - entry.commissionAmount;

/**
 * What one vendor is owed for a set of ledger lines: the gross less the cut.
 *
 * ⚠️ **Not the sum of the commissions.** Both entity docblocks used to describe
 * a payout as "the fold of that vendor's commission entries", which totals what
 * the platform *keeps* — the opposite of what a record named `VendorPayout`
 * means. The subtraction is why `CommissionEntry` captures `saleAmount` at all.
 *
 * Mixed currencies are refused for the reason they are refused above, one level
 * up: a payout is a single amount, and a single amount in two currencies is not
 * one.
 *
 * ⚠️ **A negative total is a legitimate answer, not an error to clamp.** A run
 * that picks up a cancellation's reversal without the sale it reverses — the sale
 * having been settled in an earlier period — owes the vendor less than nothing,
 * which is a claw-back against their next period. Clamping it at zero would
 * silently forgive the money and leave the ledger disagreeing with the payouts
 * folded out of it.
 */
export const payoutFor = (
  vendorId: string,
  entries: readonly [PayoutEntry, ...PayoutEntry[]],
): Effect.Effect<{ amount: number; currency: string }, MixedCurrencies> => {
  const [first, ...rest] = entries;
  const currency = first.currency;
  let amount = owedFor(first);
  for (const entry of rest) {
    if (entry.currency !== currency) {
      return Effect.fail(
        new MixedCurrencies({
          vendorId,
          currencies: [currency, entry.currency],
        }),
      );
    }
    amount += owedFor(entry);
  }
  return Effect.succeed({ amount, currency });
};
