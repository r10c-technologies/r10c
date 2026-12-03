import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

/**
 * A vendor a storefront buyer buys on account from, as the buyer sees it
 * ([ADR 0093](../../../../../../docs/adr/0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md) §5).
 * Its id is the vendor's organization.
 *
 * A read model and never stored as such: the link lives on the vendor's own
 * customer record, and every member here is read back from the vendor's
 * store when it is asked for. What it names is the buyer's own — the vendor's
 * name, and their balance and credit there.
 */
@entity({
  domain: 'sales-management',
  key: 'buyer-link',
  labelKey: 'entity:buyer-link.label',
  pluralKey: 'entity:buyer-link.plural',
})
export class BuyerLink implements Entity {
  #id?: EntityId;
  #vendorName?: string;
  #balance = 0;
  #available = 0;
  #currency = '';

  constructor(id?: EntityId) {
    this.#id = id;
  }

  @accessor({ labelKey: 'entity:buyer-link.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({ labelKey: 'entity:buyer-link.fields.vendorName' })
  get vendorName(): string | undefined {
    return this.#vendorName;
  }
  set vendorName(value: string | undefined) {
    this.#vendorName = value;
  }

  /** What the buyer owes the vendor, in minor units; below zero is credit held. */
  @accessor({
    type: 'number',
    labelKey: 'entity:buyer-link.fields.balance',
    money: { unit: 'minor', currencyMember: 'currency' },
  })
  get balance(): number {
    return this.#balance;
  }
  set balance(value: number) {
    this.#balance = value;
  }

  /** What the buyer may still buy on account there. */
  @accessor({
    type: 'number',
    labelKey: 'entity:buyer-link.fields.available',
    money: { unit: 'minor', currencyMember: 'currency' },
  })
  get available(): number {
    return this.#available;
  }
  set available(value: number) {
    this.#available = value;
  }

  /** The account's currency; empty while the vendor has set no limit. */
  @accessor({ labelKey: 'entity:buyer-link.fields.currency' })
  get currency(): string {
    return this.#currency;
  }
  set currency(value: string) {
    this.#currency = value;
  }
}
