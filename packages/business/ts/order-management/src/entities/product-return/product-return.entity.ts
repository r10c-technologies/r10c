import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';
import {
  type OrderTender,
  OrderTenders,
} from '@r10c/business-ts-sales-vocabulary';

import {
  type FiscalDocumentType,
  FiscalDocumentTypes,
} from '../../values/fiscal-document';
import { ReturnLine } from '../../values/return-line';

/** Where a return stands: claimed by its flow, settled, or let go. */
export const ProductReturnStatuses = [
  'pending',
  'settled',
  'released',
] as const;
export type ProductReturnStatus = (typeof ProductReturnStatuses)[number];

export const ProductReturnStatusTones = {
  pending: 'warning',
  settled: 'success',
} as const;

/**
 * Goods from a fulfilled order brought back
 * ([ADR 0089](../../../../../../docs/adr/0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md)):
 * which lines, how much of each, and what the return gives back.
 *
 * **Its own record, never an edit of the order.** The sale stands — its
 * document, its capture, its commission — and a return is a second fact with
 * its own money movement, the way a refund is beside a capture (ADR 0058).
 * The order only keeps how much of each line came back.
 *
 * Platform plane, `order` store, beside the order it came from. Written only
 * by the return flow: its claim writes it `pending` while the quantities are
 * held, its settle `settled` once the money went back, and a refused refund
 * `released`. A vendor reads their own; nobody writes one by a save.
 */
@entity({
  domain: 'order-management',
  key: 'product-return',
  labelMember: 'orderNumber',
  labelKey: 'entity:product-return.label',
  pluralKey: 'entity:product-return.plural',
  creatable: false,
})
export class ProductReturn implements Entity {
  // #region properties
  #id?: EntityId;
  #orderId = '';
  #orderNumber = '';
  #vendorId = '';
  #groupId = '';
  #paymentMethod: OrderTender = 'card';
  #customerId?: string;
  #status: ProductReturnStatus = 'pending';
  #lines: readonly ReturnLine[] = [];
  #amount = 0;
  #taxableBase = 0;
  #taxAmount = 0;
  #currency = '';
  #reason = '';
  #recordedBy = '';
  #recordedAt?: Date;
  #settledAt?: Date;
  #fiscalDocumentType?: FiscalDocumentType;
  #fiscalAuthorization?: string;
  #fiscalSeries?: string;
  #fiscalNumber?: string;
  #fiscalCertifiedAt?: Date;
  #fiscalAttemptAt?: Date;
  #fiscalFailure?: string;
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:product-return.fields.id', filterable: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** The order it came back from: what a vendor finds it by. */
  @accessor({
    references: { entity: 'order-management:product-order' },
    type: 'string',
    labelKey: 'entity:product-return.fields.orderId',
    filterable: true,
  })
  get orderId(): string {
    return this.#orderId;
  }
  set orderId(value: string) {
    this.#orderId = value;
  }

  /** The order's number, copied: a return is read out by it (ADR 0076 §5). */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.orderNumber',
    sortable: true,
    filterable: true,
  })
  get orderNumber(): string {
    return this.#orderNumber;
  }
  set orderNumber(value: string) {
    this.#orderNumber = value;
  }

  /** The one vendor whose order it is — the read scope's member. */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.vendorId',
    filterable: true,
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
    labelKey: 'entity:product-return.fields.groupId',
    display: 'none',
  })
  get groupId(): string {
    return this.#groupId;
  }
  set groupId(value: string) {
    this.#groupId = value;
  }

  /** How the sale was paid, and so how its money goes back (ADR 0089 §3). */
  @accessor({
    type: 'enum',
    labelKey: 'entity:product-return.fields.paymentMethod',
    enumValues: OrderTenders,
    enumLabelKey: 'entity:product-order.values.paymentMethod',
    filterable: true,
  })
  get paymentMethod(): OrderTender {
    return this.#paymentMethod;
  }
  set paymentMethod(value: OrderTender) {
    this.#paymentMethod = value;
  }

  /** The vendor's customer a sale on account was charged to, credited back. */
  @accessor({
    references: { entity: 'sales-management:customer' },
    type: 'string',
    labelKey: 'entity:product-return.fields.customerId',
    display: 'whenSet',
  })
  get customerId(): string | undefined {
    return this.#customerId;
  }
  set customerId(value: string | undefined) {
    this.#customerId = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:product-return.fields.status',
    enumValues: ProductReturnStatuses,
    enumLabelKey: 'entity:product-return.values.status',
    enumTones: ProductReturnStatusTones,
    filterable: true,
    sortable: true,
  })
  get status(): ProductReturnStatus {
    return this.#status;
  }
  set status(value: ProductReturnStatus) {
    this.#status = value;
  }

  @accessor({
    type: 'composition',
    childType: () => ReturnLine,
    labelKey: 'entity:product-return.fields.lines',
    countLabelKey: 'entity:product-return.counts.lines',
  })
  get lines(): readonly ReturnLine[] {
    return this.#lines;
  }
  set lines(value: readonly ReturnLine[]) {
    this.#lines = value;
  }

  /** What the return gives back, in minor units: its lines' shares summed. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.amount',
    money: { unit: 'minor', currencyMember: 'currency' },
    sortable: true,
  })
  get amount(): number {
    return this.#amount;
  }
  set amount(value: number) {
    this.#amount = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.taxableBase',
    money: { unit: 'minor', currencyMember: 'currency' },
    display: 'none',
  })
  get taxableBase(): number {
    return this.#taxableBase;
  }
  set taxableBase(value: number) {
    this.#taxableBase = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.taxAmount',
    money: { unit: 'minor', currencyMember: 'currency' },
    display: 'whenSet',
  })
  get taxAmount(): number {
    return this.#taxAmount;
  }
  set taxAmount(value: number) {
    this.#taxAmount = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.currency',
    display: 'none',
  })
  get currency(): string {
    return this.#currency;
  }
  set currency(value: string) {
    this.#currency = value;
  }

  /** Why it came back, as the vendor wrote it. */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.reason',
  })
  get reason(): string {
    return this.#reason;
  }
  set reason(value: string) {
    this.#reason = value;
  }

  /** The member who took the goods back: the session's party. */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.recordedBy',
    display: 'none',
  })
  get recordedBy(): string {
    return this.#recordedBy;
  }
  set recordedBy(value: string) {
    this.#recordedBy = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:product-return.fields.recordedAt',
    sortable: true,
    filterable: true,
  })
  get recordedAt(): Date | undefined {
    return this.#recordedAt;
  }
  set recordedAt(value: Date | undefined) {
    this.#recordedAt = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:product-return.fields.settledAt',
    display: 'whenSet',
  })
  get settledAt(): Date | undefined {
    return this.#settledAt;
  }
  set settledAt(value: Date | undefined) {
    this.#settledAt = value;
  }

  /**
   * The credit note certified for the return (ADR 0089 §7): `NCRE`. Every
   * fiscal member is server-owned and writable anyway, written only by the
   * fiscal sweep, as an order's are.
   */
  @accessor({
    type: 'enum',
    labelKey: 'entity:product-return.fields.fiscalDocumentType',
    display: 'whenSet',
    enumValues: FiscalDocumentTypes,
    enumLabelKey: 'entity:product-order.values.fiscalDocumentType',
  })
  get fiscalDocumentType(): FiscalDocumentType | undefined {
    return this.#fiscalDocumentType;
  }
  set fiscalDocumentType(value: FiscalDocumentType | undefined) {
    this.#fiscalDocumentType = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.fiscalAuthorization',
    display: 'whenSet',
  })
  get fiscalAuthorization(): string | undefined {
    return this.#fiscalAuthorization;
  }
  set fiscalAuthorization(value: string | undefined) {
    this.#fiscalAuthorization = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.fiscalSeries',
    display: 'whenSet',
  })
  get fiscalSeries(): string | undefined {
    return this.#fiscalSeries;
  }
  set fiscalSeries(value: string | undefined) {
    this.#fiscalSeries = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.fiscalNumber',
    display: 'whenSet',
  })
  get fiscalNumber(): string | undefined {
    return this.#fiscalNumber;
  }
  set fiscalNumber(value: string | undefined) {
    this.#fiscalNumber = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:product-return.fields.fiscalCertifiedAt',
    display: 'whenSet',
  })
  get fiscalCertifiedAt(): Date | undefined {
    return this.#fiscalCertifiedAt;
  }
  set fiscalCertifiedAt(value: Date | undefined) {
    this.#fiscalCertifiedAt = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:product-return.fields.fiscalAttemptAt',
    display: 'none',
  })
  get fiscalAttemptAt(): Date | undefined {
    return this.#fiscalAttemptAt;
  }
  set fiscalAttemptAt(value: Date | undefined) {
    this.#fiscalAttemptAt = value;
  }

  /** Why the last attempt failed; it never moves the return. */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.fiscalFailure',
    display: 'whenSet',
  })
  get fiscalFailure(): string | undefined {
    return this.#fiscalFailure;
  }
  set fiscalFailure(value: string | undefined) {
    this.#fiscalFailure = value;
  }
  // #endregion
}
