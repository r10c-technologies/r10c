import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type VendorPayoutStatus,
  VendorPayoutStatuses,
  VendorPayoutStatusTones,
} from '../../values/vendor-payout-status';

/**
 * What one vendor is owed for one {@link SettlementRun}.
 *
 * The fold of that vendor's {@link CommissionEntry} lines for the period,
 * materialized — the same relationship `StockItem` has to `StockMovement`, and
 * for the same reason: the ledger is the truth and the total is the thing people
 * read. A payout that could not be traced back to its entries would be a number
 * nobody can defend in a dispute.
 *
 * ⚠️ **It is what the platform *pays*, not what the platform keeps.**
 * {@link amount} is `Σ saleAmount − Σ commissionAmount` over those lines, which
 * is why the entry captures the base as well as the cut. Folding the commissions
 * alone would total the platform's own revenue and file it under a record named
 * for the vendor.
 *
 * `runId` rather than a date range on the payout itself, so "everything in the
 * March run" is one query and a re-run cannot half-replace a period.
 *
 * This is the surface that generalizes furthest: any partner revenue share, in
 * any future non-commerce application, is this shape with a different ledger
 * feeding it.
 *
 * Control plane, `settlement` store.
 */
@entity({
  // Named by the vendor it pays.
  labelMember: 'vendorId',
  domain: 'settlement-management',
  key: 'vendor-payout',
  labelKey: 'entity:vendor-payout.label',
  pluralKey: 'entity:vendor-payout.plural',
  // A payout is what a run computes, never typed in.
  creatable: false,
})
export class VendorPayout implements Entity {
  // #region properties
  #id?: EntityId;
  #runId: string;
  #vendorId: string;
  #amount: number;
  #currency: string;
  #status: VendorPayoutStatus = 'pending';
  #transferReference = '';
  #disbursedAt?: Date;
  #nettedIntoRunId = '';
  // #endregion

  // #region constructors
  constructor(runId = '', vendorId = '', amount = 0, currency = '') {
    this.#runId = runId;
    this.#vendorId = vendorId;
    this.#amount = amount;
    this.#currency = currency;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:vendor-payout.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({
    references: { entity: 'settlement-management:settlement-run' },
    type: 'string',
    labelKey: 'entity:vendor-payout.fields.runId',
    required: true,
    filterable: true,
  })
  get runId(): string {
    return this.#runId;
  }
  set runId(value: string) {
    this.#runId = value;
  }

  /**
   * The vendor this payout is for.
   *
   * Sortable as well as filterable because it is the only member here that can
   * name one of these records — a record search source refuses a label member
   * that is not simultaneously a string, filterable and sortable — and because a
   * statement listing every vendor's payout for one run reads by vendor.
   */
  @accessor({
    references: { entity: 'marketplace-vendor:published-vendor' },
    type: 'string',
    labelKey: 'entity:vendor-payout.fields.vendorId',
    required: true,
    sortable: true,
    filterable: true,
  })
  get vendorId(): string {
    return this.#vendorId;
  }
  set vendorId(value: string) {
    this.#vendorId = value;
  }

  /**
   * Minor units, and **what the vendor is owed** — the run's commission entries
   * for them, gross less the platform's cut. See the class note.
   */
  @accessor({
    type: 'number',
    labelKey: 'entity:vendor-payout.fields.amount',
    money: { unit: 'minor', currencyMember: 'currency' },
    required: true,
    sortable: true,
    filterable: true,
  })
  get amount(): number {
    return this.#amount;
  }
  set amount(value: number) {
    this.#amount = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:vendor-payout.fields.currency',
    required: true,
    filterable: true,
  })
  get currency(): string {
    return this.#currency;
  }
  set currency(value: string) {
    this.#currency = value;
  }

  /**
   * Server-owned, and writable on purpose: a `readonly` member is dropped
   * from serialization both ways. Only a run and the `disburse` verb move it.
   */
  @accessor({
    type: 'enum',
    labelKey: 'entity:vendor-payout.fields.status',
    enumValues: VendorPayoutStatuses,
    enumTones: VendorPayoutStatusTones,
    enumLabelKey: 'entity:vendor-payout.values.status',
    required: true,
    filterable: true,
  })
  get status(): VendorPayoutStatus {
    return this.#status;
  }
  set status(value: VendorPayoutStatus) {
    this.#status = value;
  }

  /** The bank's reference for the transfer that paid it, once disbursed. */
  @accessor({
    type: 'string',
    labelKey: 'entity:vendor-payout.fields.transferReference',
  })
  get transferReference(): string {
    return this.#transferReference;
  }
  set transferReference(value: string) {
    this.#transferReference = value;
  }

  /** When the transfer was recorded. */
  @accessor({
    type: 'date',
    labelKey: 'entity:vendor-payout.fields.disbursedAt',
    sortable: true,
  })
  get disbursedAt(): Date | undefined {
    return this.#disbursedAt;
  }
  set disbursedAt(value: Date | undefined) {
    this.#disbursedAt = value;
  }

  /** The run a carried payout was netted into, once it was. */
  @accessor({
    type: 'string',
    labelKey: 'entity:vendor-payout.fields.nettedIntoRunId',
  })
  get nettedIntoRunId(): string {
    return this.#nettedIntoRunId;
  }
  set nettedIntoRunId(value: string) {
    this.#nettedIntoRunId = value;
  }
  // #endregion
}
