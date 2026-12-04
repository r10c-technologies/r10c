import type { Invalid, StoreFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { Customer } from '../entities/customer';
import type { CustomerImport } from '../entities/customer-import';
import type { CustomerPrice } from '../values/customer-price';

/**
 * One row's writes, decided by the domain and written by the store as one
 * unit (ADR 0088 §8).
 */
export interface ImportedCustomer {
  /**
   * The customer as the row leaves it. A `create` carries a fresh id; an
   * `update` carries the revision it was read at, and only its name, fiscal
   * identity, phone and email are written — never its prices or its status.
   */
  readonly customer: Customer;
  readonly change: 'create' | 'update';
  /** The limit to set, opening the account in its currency if needed. */
  readonly limit?: { readonly creditLimit: number; readonly currency: string };
  /**
   * What the customer owed before this book: the account's first movement,
   * kind `opening`, dated `at`. The account is opened in `currency` with no
   * limit when the row sets none.
   */
  readonly opening?: {
    readonly amount: number;
    readonly currency: string;
    readonly at: Date;
  };
}

/**
 * One price row's write (ADR 0088 §10): the customer's whole price list as
 * the row leaves it, written at the revision the row read it at — a price
 * added, changed, or taken off.
 */
export interface ImportedPrices {
  readonly customerId: string;
  readonly revision: number | undefined;
  readonly prices: readonly CustomerPrice[];
  /** `create` for a price the list did not have; `update` for any other. */
  readonly change: 'create' | 'update';
}

/**
 * What became of a row: written now, or by an earlier attempt — and whether it
 * made a customer or changed one, which a replay answers too, so a resumed
 * sheet counts as its first attempt did.
 */
export interface CustomerRowOutcome {
  readonly outcome: 'created' | 'replayed';
  readonly change: 'create' | 'update';
  readonly customerId: string;
}

/**
 * Why a row's unit wrote nothing and claimed nothing: the customer moved since
 * it was read (`changed`), the account is kept in another currency
 * (`currencyMismatch`), or it moved before an opening balance could be its
 * first line (`accountMoved`).
 */
export type CustomerRowRefused =
  'changed' | 'currencyMismatch' | 'accountMoved';

/**
 * The `sales` store's writes for a customer import.
 *
 * ⚠️ **A row is one unit of work, claimed by `key`.** The customer, the limit
 * and the opening movement — with the balance it moves — commit together or
 * none does: a sheet never leaves a customer whose debt was lost halfway. A
 * second attempt with the same key answers `replayed` with the id the first
 * attempt wrote, and writes nothing.
 */
export interface CustomerImportCommands {
  /**
   * What an earlier attempt wrote under `key`, or nothing. Read before a row's
   * duplicate check, so a retried sheet is not refused for the customers its
   * first attempt created.
   */
  readonly claimed: (
    organizationId: string,
    key: string,
  ) => Effect.Effect<CustomerRowOutcome | undefined, StoreFailure | Invalid>;
  /** Write a row's records under `key`, or answer why not. */
  readonly importRow: (
    organizationId: string,
    key: string,
    row: ImportedCustomer,
  ) => Effect.Effect<
    CustomerRowOutcome | CustomerRowRefused,
    StoreFailure | Invalid
  >;
  /**
   * Write a price row's list under `key`, conditional on the revision it was
   * read at, or answer `changed` and write and claim nothing.
   */
  readonly priceRow: (
    organizationId: string,
    key: string,
    row: ImportedPrices,
  ) => Effect.Effect<CustomerRowOutcome | 'changed', StoreFailure | Invalid>;
  /**
   * Write the import's record under its id, once: an id already written
   * answers the record that is stored, so two attempts report one outcome.
   */
  readonly record: (
    organizationId: string,
    customerImport: CustomerImport,
  ) => Effect.Effect<CustomerImport, StoreFailure | Invalid>;
}

export class CustomerImportCommandsTag extends Context.Service<
  CustomerImportCommandsTag,
  CustomerImportCommands
>()('CustomerImportCommandsTag') {}

/**
 * How many rows one import takes — `sales.importMaxRows`, read from
 * configuration by the slice shell and handed to the route.
 */
export class CustomerImportLimitTag extends Context.Service<
  CustomerImportLimitTag,
  { readonly maxRows: number }
>()('CustomerImportLimitTag') {}
