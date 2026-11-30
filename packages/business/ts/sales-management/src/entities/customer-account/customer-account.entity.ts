import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

/**
 * What a customer owes a vendor, and how much they may owe
 * ([ADR 0088](../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md) §3).
 * Its id is the customer's.
 *
 * Read-only over HTTP, like a stock item: **a balance is never written, only
 * moved** — `$inc` beside the {@link AccountMovement} that explains it, in one
 * unit (ADR 0010) — and a charge is taken only by a conditional write that
 * keeps it within `creditLimit`, so two tills charging one customer at once
 * cannot both pass a limit one of them would break.
 */
@entity({
  domain: 'sales-management',
  key: 'customer-account',
  labelKey: 'entity:customer-account.label',
  pluralKey: 'entity:customer-account.plural',
})
export class CustomerAccount implements Entity {
  #id?: EntityId;
  #balance = 0;
  #creditLimit = 0;
  #currency: string;
  #version = 0;

  constructor(id?: EntityId, currency = '') {
    this.#id = id;
    this.#currency = currency;
  }

  @accessor({ labelKey: 'entity:customer-account.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** Minor units owed; zero when nothing is. */
  @accessor({
    type: 'number',
    labelKey: 'entity:customer-account.fields.balance',
    money: { unit: 'minor', currencyMember: 'currency' },
    sortable: true,
    filterable: true,
  })
  get balance(): number {
    return this.#balance;
  }
  set balance(value: number) {
    this.#balance = value;
  }

  /** The most the customer may owe; zero sells them nothing on account. */
  @accessor({
    type: 'number',
    labelKey: 'entity:customer-account.fields.creditLimit',
    money: { unit: 'minor', currencyMember: 'currency' },
  })
  get creditLimit(): number {
    return this.#creditLimit;
  }
  set creditLimit(value: number) {
    this.#creditLimit = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:customer-account.fields.currency',
  })
  get currency(): string {
    return this.#currency;
  }
  set currency(value: string) {
    this.#currency = value;
  }

  /** Moves with every movement, so a reader can tell two balances apart. */
  @accessor({
    type: 'number',
    labelKey: 'entity:customer-account.fields.version',
  })
  get version(): number {
    return this.#version;
  }
  set version(value: number) {
    this.#version = value;
  }

  /** What the customer may still buy on account. */
  get available(): number {
    return Math.max(0, this.#creditLimit - this.#balance);
  }
}
