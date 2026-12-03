import type { Invalid, StoreFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { AccountMovement } from '../entities/account-movement';
import type { CustomerAccount } from '../entities/customer-account';
import type {
  AccountCurrencyMismatch,
  CreditLimitExceeded,
  CreditRefundExceedsCredit,
  InterestWaiverExceedsInterest,
} from '../failures/sales-failures';

/** What reaching an organization's `sales` store can fail with. */
export type SalesStoreFailure = StoreFailure | Invalid;

/** A movement written, or the one a repeated command already wrote. */
export type MovementOutcome =
  | { readonly _tag: 'recorded'; readonly movement: AccountMovement }
  | { readonly _tag: 'replayed'; readonly movement: AccountMovement };

export interface ChargeRequest {
  readonly customerId: string;
  readonly orderId: string;
  readonly orderNumber?: string;
  readonly amount: number;
  readonly currency: string;
  /** The storefront buyer the coordinator verified, re-checked at the charge. */
  readonly partyId?: string;
}

export interface PaymentRequest {
  readonly customerId: string;
  readonly amount: number;
  readonly currency: string;
  readonly reference?: string;
}

/** Goods from a sale on account brought back, credited at their share. */
export interface ReturnCreditRequest {
  readonly customerId: string;
  readonly orderId: string;
  readonly orderNumber?: string;
  /** The return whose share this is; the movement's reference. */
  readonly returnId: string;
  readonly amount: number;
  readonly currency: string;
}

/** Credit the customer holds, paid back to them in cash. */
export interface CreditRefundRequest {
  readonly customerId: string;
  readonly amount: number;
  readonly currency: string;
  readonly reference?: string;
}

/**
 * A month's interest (ADR 0091 §3): posted under the id the month derives,
 * dated at the month's close, in the account's currency.
 */
export interface InterestRequest {
  readonly customerId: string;
  /** `YYYY-MM`. */
  readonly period: string;
  readonly amount: number;
  readonly currency: string;
  /** The month's close, which the movement is dated at. */
  readonly at: Date;
}

/** Interest forgiven, at most what is still open (ADR 0091 §4). */
export interface InterestWaiverRequest {
  readonly customerId: string;
  readonly amount: number;
  readonly currency: string;
  readonly reference?: string;
}

/** An account a receivables pass looks at: one that owes something. */
export interface OwingAccount {
  readonly organizationId: string;
  readonly customerId: string;
}

/**
 * A customer's account, one organization's `sales` store at a time
 * (ADR 0088 §3).
 *
 * ⚠️ **A balance is never read-modify-written** (ADR 0010): it moves by
 * `$inc`, beside the movement that explains it, in one unit — and a charge is
 * a **conditional** write that matches only while the balance plus the charge
 * stays within the limit, so concurrent charges cannot pass it together.
 * Every write that a flow dispatches is claimed on its command, so a
 * redelivery answers the first.
 */
export interface CustomerLedger {
  /** The account as it stands; `undefined` before its limit is first set. */
  readonly account: (
    organizationId: string,
    customerId: string,
  ) => Effect.Effect<CustomerAccount | undefined, SalesStoreFailure>;
  /**
   * Set the most a customer may owe, opening the account in `currency` the
   * first time. A limit below the balance stops new charges and moves nothing.
   */
  readonly setLimit: (
    organizationId: string,
    customerId: string,
    creditLimit: number,
    currency: string,
  ) => Effect.Effect<
    CustomerAccount,
    AccountCurrencyMismatch | SalesStoreFailure
  >;
  /** A sale on account, within the limit; claimed on the command. */
  readonly charge: (
    organizationId: string,
    request: ChargeRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    CreditLimitExceeded | AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * Undo a charge whose checkout compensated: one `charge-reversal` for it,
   * whatever the redelivery. `not-charged` when the charge never landed or
   * was already reversed — a compensation is delivered at least once.
   */
  readonly reverseCharge: (
    organizationId: string,
    chargeId: string,
  ) => Effect.Effect<'reversed' | 'not-charged', SalesStoreFailure>;
  /**
   * A payment on account; claimed on the command. It may exceed what is owed:
   * the rest is credit the customer holds, which the next charge draws first
   * (ADR 0089 §6).
   */
  readonly pay: (
    organizationId: string,
    request: PaymentRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * Credit a return's share to the account of the sale it came from
   * (ADR 0089 §5) — never conditional, since the return's refund already
   * stands. One `return-credit` per return, whatever the redelivery: claimed
   * on the command, and keyed on the return.
   */
  readonly credit: (
    organizationId: string,
    request: ReturnCreditRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * Pay held credit back in cash: a conditional write that matches only while
   * `balance + amount <= 0`, so two tills cannot both give it back.
   */
  readonly refundCredit: (
    organizationId: string,
    request: CreditRefundRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    CreditRefundExceedsCredit | AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * A month's interest, once: the movement's id is derived from the customer
   * and the month, so a second post answers `replayed` with the first
   * (ADR 0091 §3). Raises `interestOpen` with the balance.
   */
  readonly postInterest: (
    organizationId: string,
    request: InterestRequest,
  ) => Effect.Effect<
    MovementOutcome,
    AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * Forgive interest: a conditional write that matches only while
   * `interestOpen >= amount`, so two waivers cannot both pass it.
   */
  readonly waiveInterest: (
    organizationId: string,
    request: InterestWaiverRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    InterestWaiverExceedsInterest | AccountCurrencyMismatch | SalesStoreFailure
  >;
  /**
   * Claim the next reminder (ADR 0091 §5): moves `remindedAt` to `at` only
   * while it still holds `read`, the value the caller decided on. `true` when
   * this caller won and should send.
   */
  readonly claimReminder: (
    organizationId: string,
    customerId: string,
    read: Date | undefined,
    at: Date,
  ) => Effect.Effect<boolean, SalesStoreFailure>;
  /**
   * Every account that owes something, across every organization this slice
   * writes — what a receivables pass visits. Only the owning slice enumerates
   * its tenant databases.
   */
  readonly owing: () => Effect.Effect<
    readonly OwingAccount[],
    SalesStoreFailure
  >;
  /** One customer's movements, oldest first. */
  readonly movements: (
    organizationId: string,
    customerId: string,
  ) => Effect.Effect<readonly AccountMovement[], SalesStoreFailure>;
}

export class CustomerLedgerTag extends Context.Service<
  CustomerLedgerTag,
  CustomerLedger
>()('CustomerLedgerTag') {}
