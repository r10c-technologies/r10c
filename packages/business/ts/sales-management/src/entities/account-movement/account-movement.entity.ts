import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type AccountMovementKind,
  AccountMovementKinds,
  AccountMovementKindTones,
} from '../../values/account-movement-kind';

/**
 * One line of a customer's account — a sale on account, a payment, a
 * correction — **append-only** (ADR 0088 §3, as ADR 0010 is for stock). No
 * edit and no delete: a mistake is undone by a movement of its own kind, so
 * the statement a customer is shown can always be added up.
 *
 * `amount` is signed as it moves the balance: a charge positive, everything
 * else negative.
 */
@entity({
  domain: 'sales-management',
  key: 'account-movement',
  labelKey: 'entity:account-movement.label',
  pluralKey: 'entity:account-movement.plural',
})
export class AccountMovement implements Entity {
  #id?: EntityId;
  #customerId: string;
  #kind: AccountMovementKind;
  #amount: number;
  #currency: string;
  #orderId?: string;
  #orderNumber?: string;
  #reference?: string;
  #recordedAt: Date;

  constructor(
    customerId = '',
    kind: AccountMovementKind = 'payment',
    amount = 0,
    currency = '',
    recordedAt = new Date(0),
  ) {
    this.#customerId = customerId;
    this.#kind = kind;
    this.#amount = amount;
    this.#currency = currency;
    this.#recordedAt = recordedAt;
  }

  @accessor({ labelKey: 'entity:account-movement.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** Whose account; filterable, since a statement is one customer's lines. */
  @accessor({
    type: 'string',
    labelKey: 'entity:account-movement.fields.customerId',
    required: true,
    filterable: true,
  })
  get customerId(): string {
    return this.#customerId;
  }
  set customerId(value: string) {
    this.#customerId = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:account-movement.fields.kind',
    enumValues: AccountMovementKinds,
    enumTones: AccountMovementKindTones,
    enumLabelKey: 'entity:account-movement.values.kind',
    required: true,
    filterable: true,
  })
  get kind(): AccountMovementKind {
    return this.#kind;
  }
  set kind(value: AccountMovementKind) {
    this.#kind = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:account-movement.fields.amount',
    money: { unit: 'minor', currencyMember: 'currency' },
    required: true,
  })
  get amount(): number {
    return this.#amount;
  }
  set amount(value: number) {
    this.#amount = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:account-movement.fields.currency',
    required: true,
  })
  get currency(): string {
    return this.#currency;
  }
  set currency(value: string) {
    this.#currency = value;
  }

  /** The order a charge or credit was for; absent on a payment. */
  @accessor({
    type: 'string',
    labelKey: 'entity:account-movement.fields.orderId',
    filterable: true,
  })
  get orderId(): string | undefined {
    return this.#orderId;
  }
  set orderId(value: string | undefined) {
    this.#orderId = value;
  }

  /** The order's number as the receipt prints it, so a statement reads it. */
  @accessor({
    type: 'string',
    labelKey: 'entity:account-movement.fields.orderNumber',
  })
  get orderNumber(): string | undefined {
    return this.#orderNumber;
  }
  set orderNumber(value: string | undefined) {
    this.#orderNumber = value;
  }

  /** What the cashier wrote on a payment — a receipt or transfer number. */
  @accessor({
    type: 'string',
    labelKey: 'entity:account-movement.fields.reference',
  })
  get reference(): string | undefined {
    return this.#reference;
  }
  set reference(value: string | undefined) {
    this.#reference = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:account-movement.fields.recordedAt',
    required: true,
    sortable: true,
    filterable: true,
  })
  get recordedAt(): Date {
    return this.#recordedAt;
  }
  set recordedAt(value: Date) {
    this.#recordedAt = value;
  }
}
