import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import { CollectedBy } from '../../values/commission';
import {
  type CommissionEntryKind,
  CommissionEntryKinds,
} from '../../values/commission-entry-kind';

/**
 * One sale's commission, recorded when the sale happens rather than computed
 * when a payout is prepared.
 *
 * This is the ledger a {@link VendorPayout} is a fold of, and having it is what
 * makes a payout **reconstructible**. Computing commission at payout time
 * instead would mean re-reading orders through whatever the agreement says
 * *today*, so a rate change would silently rewrite history — the same class of
 * bug as storing a price by reference instead of capturing it.
 *
 * `commissionAmount` is captured, not derived from a rate held elsewhere, for
 * exactly that reason. The `Agreement` in force is an input at write time and
 * never read again for this line.
 *
 * {@link saleAmount} is captured beside it, so the line states the base as well
 * as the cut. Without it the entry says what the platform took and nothing about
 * what it took a share *of*, which makes it unauditable in exactly the dispute
 * capturing commission at sale time exists to survive — and leaves
 * {@link VendorPayout} with no way to total what the vendor is actually owed.
 *
 * {@link occurredAt} and {@link runId} are what a {@link SettlementRun} selects
 * on: the first says which period a line falls in, the second says whether some
 * run has already paid it. A ledger with neither can be folded once and never
 * twice.
 *
 * {@link kind} is how a sale is undone. A cancelled, refunded order does not
 * delete this line or edit its amounts — it writes a mirror of it with both
 * signs flipped, and both rows stay on file. Deleting would leave a total
 * nothing explains; editing would erase what the platform actually took, which
 * is the evidence this ledger exists to hold.
 *
 * Control plane, `settlement` store.
 */
@entity({
  // Named by the order it was folded from, which resolves to its number.
  labelMember: 'orderId',
  domain: 'settlement-management',
  key: 'commission-entry',
  labelKey: 'entity:commission-entry.label',
  pluralKey: 'entity:commission-entry.plural',
  // Folded from the sale and its payment per ADR 0057, never typed in.
  creatable: false,
})
export class CommissionEntry implements Entity {
  // #region properties
  #id?: EntityId;
  #orderId: string;
  #vendorId: string;
  #saleAmount: number;
  #commissionAmount: number;
  #currency: string;
  #occurredAt?: Date;
  #runId?: string;
  #kind: CommissionEntryKind;
  #collectedBy: CollectedBy = 'platform';
  #returnId?: string;
  // #endregion

  // #region constructors
  constructor(
    orderId = '',
    vendorId = '',
    saleAmount = 0,
    commissionAmount = 0,
    currency = '',
    occurredAt?: Date,
    kind: CommissionEntryKind = 'sale',
  ) {
    this.#orderId = orderId;
    this.#vendorId = vendorId;
    this.#saleAmount = saleAmount;
    this.#commissionAmount = commissionAmount;
    this.#currency = currency;
    this.#occurredAt = occurredAt;
    this.#kind = kind;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:commission-entry.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /**
   * The order this line was earned on, named by its number on a screen rather
   * than its id: a reference the host resolves through the order shell's
   * label registration (entifix ADR 0030, #566).
   */
  @accessor({
    type: 'string',
    references: { entity: 'order-management:product-order' },
    labelKey: 'entity:commission-entry.fields.orderId',
    required: true,
    filterable: true,
  })
  get orderId(): string {
    return this.#orderId;
  }
  set orderId(value: string) {
    this.#orderId = value;
  }

  /**
   * Filterable: a payout is exactly "every entry for this vendor, unpaid" —
   * `vendorId` and an absent {@link runId}, which is that sentence as a query.
   *
   * Sortable as well, because it is the only member of this entity that can
   * name one of its records: a record search source refuses a label member that
   * is not simultaneously a string, filterable **and** sortable, and every other
   * member here is a number, a date or an opaque id.
   */
  @accessor({
    references: { entity: 'marketplace-vendor:published-vendor' },
    type: 'string',
    labelKey: 'entity:commission-entry.fields.vendorId',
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
   * What this vendor's lines on the order came to, in minor units, before the
   * platform's cut.
   *
   * The **base** the commission was a share of, captured for the same reason the
   * commission itself is. A payout is `saleAmount − commissionAmount` summed, so
   * without this member the fold below it can only total what the platform keeps
   * — and a vendor reading a statement cannot check the arithmetic against
   * anything.
   */
  @accessor({
    type: 'number',
    labelKey: 'entity:commission-entry.fields.saleAmount',
    money: { unit: 'minor', currencyMember: 'currency' },
    required: true,
    sortable: true,
    filterable: true,
  })
  get saleAmount(): number {
    return this.#saleAmount;
  }
  set saleAmount(value: number) {
    this.#saleAmount = value;
  }

  /** Minor units, captured at sale time under the agreement then in force. */
  @accessor({
    type: 'number',
    labelKey: 'entity:commission-entry.fields.commissionAmount',
    money: { unit: 'minor', currencyMember: 'currency' },
    required: true,
    sortable: true,
    filterable: true,
  })
  get commissionAmount(): number {
    return this.#commissionAmount;
  }
  set commissionAmount(value: number) {
    this.#commissionAmount = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:commission-entry.fields.currency',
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
   * When the sale this line is a cut of was paid for.
   *
   * ⚠️ **The capture's own timestamp, never `now`.** It is what a
   * {@link SettlementRun} compares against its period, so stamping the moment
   * the message happened to be handled would file a line under whichever period
   * the consumer was running in — and a redelivery, a replay or a rebuild would
   * file the same sale differently each time.
   *
   * Sortable and filterable because selecting a period is the only query a run
   * makes.
   */
  @accessor({
    type: 'date',
    labelKey: 'entity:commission-entry.fields.occurredAt',
    required: true,
    sortable: true,
    filterable: true,
  })
  get occurredAt(): Date | undefined {
    return this.#occurredAt;
  }
  set occurredAt(value: Date | undefined) {
    this.#occurredAt = value;
  }

  /**
   * The {@link SettlementRun} that has already folded this line, if one has.
   *
   * **Absent means unsettled**, and that is the whole mechanism: a run selects
   * the entries in its period that carry no run id and stamps itself onto them
   * in the same write, so a second run over the same period finds nothing left
   * and a vendor cannot be paid twice for one sale.
   *
   * Optional rather than nullable, and filterable so "unpaid" is expressible.
   */
  @accessor({
    references: { entity: 'settlement-management:settlement-run' },
    type: 'string',
    labelKey: 'entity:commission-entry.fields.runId',
    filterable: true,
  })
  get runId(): string | undefined {
    return this.#runId;
  }
  set runId(value: string | undefined) {
    this.#runId = value;
  }

  /**
   * Whether this line records a sale or reverses one.
   *
   * A reversal is the same line with {@link saleAmount} and
   * {@link commissionAmount} negated, so the fold that totals a payout needs no
   * sign handling at all and a vendor's statement shows both movements.
   *
   * ⚠️ **A run may therefore produce a negative {@link VendorPayout}**, which is
   * a claw-back against the next period. Allowed, never clamped: clamping at
   * zero would silently forgive the money and make the ledger disagree with
   * itself.
   *
   * Filterable so "only the reversals" is expressible, and because a member's
   * metadata is the server-side query allowlist. Not sortable — nothing orders
   * a ledger by it.
   */
  @accessor({
    type: 'enum',
    labelKey: 'entity:commission-entry.fields.kind',
    enumValues: CommissionEntryKinds,
    enumLabelKey: 'entity:commission-entry.values.kind',
    required: true,
    sortable: false,
    filterable: true,
  })
  get kind(): CommissionEntryKind {
    return this.#kind;
  }
  set kind(value: CommissionEntryKind) {
    this.#kind = value;
  }

  /**
   * Who holds the sale's money: the platform for a card captured at checkout,
   * the vendor for cash a courier collected on delivery. A payout pays the
   * gross less the cut for the first, and debits only the cut for the second —
   * the vendor already has the cash (ADR 0070).
   */
  @accessor({
    type: 'enum',
    labelKey: 'entity:commission-entry.fields.collectedBy',
    enumValues: CollectedBy,
    enumLabelKey: 'entity:commission-entry.values.collectedBy',
    required: true,
    sortable: false,
    filterable: true,
  })
  get collectedBy(): CollectedBy {
    return this.#collectedBy;
  }
  set collectedBy(value: CollectedBy) {
    this.#collectedBy = value;
  }

  /**
   * The return a reversal mirrors, when it mirrors one rather than a
   * cancellation (ADR 0089 §4). One reversal per return and vendor, so a sale
   * returned in parts holds one line for each part.
   */
  @accessor({
    type: 'string',
    labelKey: 'entity:commission-entry.fields.returnId',
    display: 'whenSet',
    filterable: true,
  })
  get returnId(): string | undefined {
    return this.#returnId;
  }
  set returnId(value: string | undefined) {
    this.#returnId = value;
  }
  // #endregion
}
