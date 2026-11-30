import type { Invalid, StoreFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { AccountMovement } from '../entities/account-movement';
import type { CustomerAccount } from '../entities/customer-account';
import type {
  AccountCurrencyMismatch,
  CreditLimitExceeded,
  PaymentExceedsBalance,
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
}

export interface PaymentRequest {
  readonly customerId: string;
  readonly amount: number;
  readonly currency: string;
  readonly reference?: string;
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
  /** A payment on account, at most what is owed; claimed on the command. */
  readonly pay: (
    organizationId: string,
    request: PaymentRequest,
    commandId: string | undefined,
  ) => Effect.Effect<
    MovementOutcome,
    PaymentExceedsBalance | AccountCurrencyMismatch | SalesStoreFailure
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
