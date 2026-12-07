import type { NotFound, StoreFailure, StoreFault } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { Agreement } from '../entities/agreement';
import type {
  MixedCurrencies,
  PayoutNotPending,
} from '../failures/settlement-failures';
import type { PayoutEntry, VendorCommission } from '../values/commission';

/**
 * One half of a sale, as one message contributes it. The sale itself is
 * `order.placed` (the lines, priced) joined with `payment.captured` (that money
 * moved); its reversal is `order.cancelled` joined with `payment.refunded`.
 * No message in either pair is sufficient alone.
 *
 * A **return** is one message, `order.returned`, which carries its own share
 * and settles only once its money went back (ADR 0089 §4): it needs no refund
 * to pair with, only the sale it mirrors.
 */
export type SaleHalf =
  | {
      readonly commissions: readonly VendorCommission[];
      readonly unpriced: readonly string[];
      /** The order's tender: a cash-on-delivery order cancelled uncollected voids. */
      readonly paymentMethod: string;
      /**
       * The order's channel type, absent for a storefront sale. With the tender
       * it decides who holds the money (`collectedByVendor`), so the half that
       * carries both is the one that decides — a capture knows neither channel
       * nor, for a counter sale, whose terminal took the card.
       */
      readonly channelType?: string;
    }
  | {
      readonly decidedAt: string;
      /** Minor units the capture allocated to this order. */
      readonly captured: number;
    }
  | { readonly cancelledAt: string }
  | {
      readonly refundedAt: string;
      /** Minor units given back for this order. */
      readonly refunded: number;
    }
  | {
      readonly returnId: string;
      readonly returnedAt: string;
      /** Minor units the return gave back. */
      readonly returned: number;
    };

/** What contributing a half did. */
export type FoldOutcome =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'duplicate' }
  /** A cash-on-delivery order cancelled before any cash changed hands. */
  | { readonly kind: 'voided' }
  | {
      readonly kind: 'written';
      readonly folded: number;
      readonly reversed: number;
    };

/**
 * The join behind the commission ledger (ADR 0057, 0058 §9).
 *
 * ⚠️ **Both pairs land on one join record per order**, and the reversal will
 * not run until the sale has: a reversal cannot precede the sale it mirrors.
 * Each return lands there too, reversed once, its share telescoped onto the
 * returns before it so that a sale returned in parts reverses to exactly the
 * sale (ADR 0089 §4).
 * Whichever message completes a pair writes its entries, in the same unit as
 * that message's claim, so a redelivery folds nothing twice.
 */
export interface SaleJoin {
  /** Each vendor's agreement in force, newest first. */
  readonly agreementsFor: (
    vendorIds: readonly string[],
  ) => Effect.Effect<ReadonlyMap<string, Agreement>, StoreFault>;
  readonly contribute: (
    claim: { readonly consumer: string; readonly eventId: string },
    orderId: string,
    half: SaleHalf,
  ) => Effect.Effect<FoldOutcome, StoreFailure>;
}

export class SaleJoinTag extends Context.Service<SaleJoinTag, SaleJoin>()(
  'SaleJoinTag',
) {}

/** What one settlement pass did. */
export type RunOutcome =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'calculated';
      readonly runId: string;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly payouts: number;
      readonly entries: number;
    };

/**
 * Settles what the ledger holds unsettled: one run, a payout per vendor — the
 * gross less the cut, and possibly negative — all in one unit. It announces
 * nothing, since no slice subscribes to a completed run (ADR 0068).
 */
export interface SettlementRunStore {
  /** Fails `MixedCurrencies` when one vendor's unsettled lines disagree. */
  readonly settleOnce: () => Effect.Effect<
    RunOutcome,
    StoreFailure | MixedCurrencies
  >;
}

export class SettlementRunStoreTag extends Context.Service<
  SettlementRunStoreTag,
  SettlementRunStore
>()('SettlementRunStoreTag') {}

/**
 * The ledger as a vendor's balance reads it (#562): their lines no run has
 * claimed yet — exactly the lines the next run would fold into their payout.
 */
export interface SettlementLedger {
  readonly unsettledFor: (
    vendorId: string,
  ) => Effect.Effect<readonly PayoutEntry[], StoreFault>;
  /**
   * The vendor's carried payouts no run has netted yet (ADR 0058 §9): debts
   * the next run takes out of what it pays them.
   */
  readonly carriedFor: (
    vendorId: string,
  ) => Effect.Effect<readonly CarriedPayout[], StoreFault>;
}

/** A carried payout as a run nets it: what it owes, and in what. */
export interface CarriedPayout {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
}

/**
 * Recording the transfer that paid a payout: one conditional write on
 * `pending`, so two operators recording one transfer leave exactly one
 * winner. The run moves to `paid` in the same unit once none of its payouts
 * is still owed.
 */
export interface PayoutDisbursement {
  readonly disburse: (
    payoutId: string,
    transfer: {
      readonly transferReference: string;
      readonly at: Date;
      /** The request's `Idempotency-Key`: a retry answers the first outcome. */
      readonly commandId?: string;
    },
  ) => Effect.Effect<
    { readonly runPaid: boolean },
    NotFound | PayoutNotPending | StoreFailure
  >;
}

export class PayoutDisbursementTag extends Context.Service<
  PayoutDisbursementTag,
  PayoutDisbursement
>()('PayoutDisbursementTag') {}

export class SettlementLedgerTag extends Context.Service<
  SettlementLedgerTag,
  SettlementLedger
>()('SettlementLedgerTag') {}
