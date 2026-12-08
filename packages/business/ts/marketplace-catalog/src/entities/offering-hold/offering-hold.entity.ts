import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

/** Whether a hold still keeps its offering off the storefront. */
export const OFFERING_HOLD_STATUSES = ['held', 'released'] as const;
export type OfferingHoldStatus = (typeof OFFERING_HOLD_STATUSES)[number];

/**
 * The platform's operator taking one published offering off the storefront
 * ([ADR 0099](../../../../../../docs/adr/0099-an-operator-holds-an-offering-and-a-hold-is-its-own-record.md)):
 * a counterfeit, a listing that breaks the rules, a price that is plainly a
 * typo. **Its own record**, never a flag on the projection alone — the
 * projection is replaced wholesale by every republication (ADR 0009), and a
 * moderation decision must outlive the vendor's next save. The projection
 * carries the hold as `operatorHeld`, written from this record.
 *
 * Kept after it is released, as the history of what the platform did to a
 * shop's listing and why: the shop reads its own holds, the operator all.
 *
 * Platform plane, `published-catalog` store.
 */
@entity({
  domain: 'marketplace-catalog',
  key: 'offering-hold',
  labelMember: 'offeringName',
  labelKey: 'entity:offering-hold.label',
  pluralKey: 'entity:offering-hold.plural',
})
export class OfferingHold implements Entity {
  // #region properties
  #id?: EntityId;
  #offeringId: string;
  #offeringName = '';
  #vendorId = '';
  #reason: string;
  #status: OfferingHoldStatus = 'held';
  #heldAt?: Date;
  #heldBy = '';
  #releasedAt?: Date;
  #releasedBy?: string;
  // #endregion

  // #region constructor
  constructor(offeringId: string, reason: string) {
    this.#offeringId = offeringId;
    this.#reason = reason;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:offering-hold.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** The published offering held: the projection's id, which is the offering's. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.offeringId',
    required: true,
    filterable: true,
    references: { entity: 'marketplace-catalog:published-offering' },
  })
  get offeringId(): string {
    return this.#offeringId;
  }
  set offeringId(value: string) {
    this.#offeringId = value;
  }

  /** Its name when it was held, so the history reads after it is gone. Server-owned. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.offeringName',
    sortable: true,
  })
  get offeringName(): string {
    return this.#offeringName;
  }
  set offeringName(value: string) {
    this.#offeringName = value;
  }

  /** The shop that sells it, which is who may read the hold. Server-owned. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.vendorId',
    filterable: true,
    references: { entity: 'marketplace-vendor:published-vendor' },
  })
  get vendorId(): string {
    return this.#vendorId;
  }
  set vendorId(value: string) {
    this.#vendorId = value;
  }

  /** Why, in words the shop reads on its own offering. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.reason',
    required: true,
  })
  get reason(): string {
    return this.#reason;
  }
  set reason(value: string) {
    this.#reason = value;
  }

  /** Server-owned: `held` until the operator releases it. */
  @accessor({
    type: 'enum',
    enumValues: OFFERING_HOLD_STATUSES,
    enumLabelKey: 'entity:offering-hold.statuses',
    labelKey: 'entity:offering-hold.fields.status',
    filterable: true,
    sortable: true,
  })
  get status(): OfferingHoldStatus {
    return this.#status;
  }
  set status(value: OfferingHoldStatus) {
    this.#status = value;
  }

  /** Server-owned. */
  @accessor({
    type: 'date',
    labelKey: 'entity:offering-hold.fields.heldAt',
    sortable: true,
  })
  get heldAt(): Date | undefined {
    return this.#heldAt;
  }
  set heldAt(value: Date | undefined) {
    this.#heldAt = value;
  }

  /** The operator who held it. Server-owned. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.heldBy',
  })
  get heldBy(): string {
    return this.#heldBy;
  }
  set heldBy(value: string) {
    this.#heldBy = value;
  }

  /** Server-owned. */
  @accessor({
    type: 'date',
    labelKey: 'entity:offering-hold.fields.releasedAt',
  })
  get releasedAt(): Date | undefined {
    return this.#releasedAt;
  }
  set releasedAt(value: Date | undefined) {
    this.#releasedAt = value;
  }

  /** The operator who released it. Server-owned. */
  @accessor({
    type: 'string',
    labelKey: 'entity:offering-hold.fields.releasedBy',
  })
  get releasedBy(): string | undefined {
    return this.#releasedBy;
  }
  set releasedBy(value: string | undefined) {
    this.#releasedBy = value;
  }
  // #endregion
}
