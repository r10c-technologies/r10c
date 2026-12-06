import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type ReturnMode,
  ReturnModes,
  type ReturnRequestReason,
  ReturnRequestReasons,
  type ReturnRequestStatus,
  ReturnRequestStatuses,
  ReturnRequestStatusTones,
} from '../../values/return-request';

/**
 * One line of a request: an order line's index and how much of it, and the
 * line's name as it was sold — copied when the request is made, so a seller
 * reads which product without opening the order.
 */
export class ReturnRequestLine {
  #itemIndex = 0;
  #name = '';
  #quantity = 0;

  // The address of the line on its order: what the return claims by, and no
  // use to a person reading the request.
  @accessor({
    type: 'number',
    labelKey: 'entity:return-request-line.fields.itemIndex',
    display: 'none',
  })
  get itemIndex(): number {
    return this.#itemIndex;
  }
  set itemIndex(value: number) {
    this.#itemIndex = value;
  }

  // Server-owned (ADR 0090 §2): overwritten from the order when the request
  // is made, whatever a buyer sends.
  @accessor({ labelKey: 'entity:return-request-line.fields.name' })
  get name(): string {
    return this.#name;
  }
  set name(value: string) {
    this.#name = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:return-request-line.fields.quantity',
  })
  get quantity(): number {
    return this.#quantity;
  }
  set quantity(value: number) {
    this.#quantity = value;
  }
}

/**
 * A buyer asking to return goods from a fulfilled storefront order
 * ([ADR 0090](../../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md)).
 *
 * **A request is not a return.** It claims nothing: the quantities are
 * checked when it is made and again when the return flow claims them, so an
 * abandoned request never blocks a return the vendor records over the
 * counter. The vendor accepts it — which starts the return — or declines it;
 * the buyer may withdraw it while it is open. At most one per order is open.
 *
 * Platform plane, `order` store. Written by the buyer's route and the
 * vendor's two verbs, each a conditional write on the status it leaves; a
 * vendor reads their own.
 */
@entity({
  domain: 'order-management',
  key: 'return-request',
  labelMember: 'orderNumber',
  labelKey: 'entity:return-request.label',
  pluralKey: 'entity:return-request.plural',
  creatable: false,
})
export class ReturnRequest implements Entity {
  // #region properties
  #id?: EntityId;
  #orderId = '';
  #orderNumber = '';
  #vendorId = '';
  #groupId = '';
  #lines: readonly ReturnRequestLine[] = [];
  #reason: ReturnRequestReason = 'other';
  #note?: string;
  #status: ReturnRequestStatus = 'requested';
  #mode?: ReturnMode;
  #returnId?: string;
  #declineReason?: string;
  #requestedAt?: Date;
  #decidedAt?: Date;
  #version = 1;
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:return-request.fields.id', filterable: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:return-request.fields.orderId',
    filterable: true,
    display: 'none',
  })
  get orderId(): string {
    return this.#orderId;
  }
  set orderId(value: string) {
    this.#orderId = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:return-request.fields.orderNumber',
    filterable: true,
    sortable: true,
  })
  get orderNumber(): string {
    return this.#orderNumber;
  }
  set orderNumber(value: string) {
    this.#orderNumber = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:return-request.fields.vendorId',
    display: 'none',
  })
  get vendorId(): string {
    return this.#vendorId;
  }
  set vendorId(value: string) {
    this.#vendorId = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:return-request.fields.groupId',
    display: 'none',
  })
  get groupId(): string {
    return this.#groupId;
  }
  set groupId(value: string) {
    this.#groupId = value;
  }

  @accessor({
    type: 'composition',
    childType: () => ReturnRequestLine,
    labelKey: 'entity:return-request.fields.lines',
    countLabelKey: 'entity:return-request.counts.lines',
  })
  get lines(): readonly ReturnRequestLine[] {
    return this.#lines;
  }
  set lines(value: readonly ReturnRequestLine[]) {
    this.#lines = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:return-request.fields.reason',
    enumValues: ReturnRequestReasons,
    enumLabelKey: 'entity:return-request.values.reason',
    filterable: true,
  })
  get reason(): ReturnRequestReason {
    return this.#reason;
  }
  set reason(value: ReturnRequestReason) {
    this.#reason = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:return-request.fields.note' })
  get note(): string | undefined {
    return this.#note;
  }
  set note(value: string | undefined) {
    this.#note = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:return-request.fields.status',
    enumValues: ReturnRequestStatuses,
    enumTones: ReturnRequestStatusTones,
    enumLabelKey: 'entity:return-request.values.status',
    filterable: true,
    sortable: true,
  })
  get status(): ReturnRequestStatus {
    return this.#status;
  }
  set status(value: ReturnRequestStatus) {
    this.#status = value;
  }

  /** How accepted goods come back; set when accepted. */
  @accessor({
    type: 'enum',
    labelKey: 'entity:return-request.fields.mode',
    enumValues: ReturnModes,
    enumLabelKey: 'entity:return-request.values.mode',
  })
  get mode(): ReturnMode | undefined {
    return this.#mode;
  }
  set mode(value: ReturnMode | undefined) {
    this.#mode = value;
  }

  /**
   * The return the acceptance started; its flow is keyed on this request. A
   * reference, so a seller reads the return by its order rather than its id.
   */
  @accessor({
    references: { entity: 'order-management:product-return' },
    type: 'string',
    labelKey: 'entity:return-request.fields.returnId',
  })
  get returnId(): string | undefined {
    return this.#returnId;
  }
  set returnId(value: string | undefined) {
    this.#returnId = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:return-request.fields.declineReason',
  })
  get declineReason(): string | undefined {
    return this.#declineReason;
  }
  set declineReason(value: string | undefined) {
    this.#declineReason = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:return-request.fields.requestedAt',
    sortable: true,
  })
  get requestedAt(): Date | undefined {
    return this.#requestedAt;
  }
  set requestedAt(value: Date | undefined) {
    this.#requestedAt = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:return-request.fields.decidedAt',
  })
  get decidedAt(): Date | undefined {
    return this.#decidedAt;
  }
  set decidedAt(value: Date | undefined) {
    this.#decidedAt = value;
  }

  /** 1 when asked, 2 once decided or withdrawn: its events' version. */
  @accessor({
    type: 'number',
    labelKey: 'entity:return-request.fields.version',
    display: 'none',
  })
  get version(): number {
    return this.#version;
  }
  set version(value: number) {
    this.#version = value;
  }
  // #endregion
}
