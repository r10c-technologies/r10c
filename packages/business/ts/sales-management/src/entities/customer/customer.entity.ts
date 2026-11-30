import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';
import {
  type BuyerTaxIdType,
  BuyerTaxIdTypes,
} from '@r10c/business-ts-tax-policy';

import {
  type CustomerPrice,
  CustomerPriceRow,
} from '../../values/customer-price';
import {
  type CustomerStatus,
  CustomerStatuses,
  CustomerStatusTones,
} from '../../values/customer-status';

/**
 * Someone a vendor sells to by name — the contractor who buys every week, the
 * workshop that pays at the end of the month
 * ([ADR 0088](../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)).
 *
 * SID's Customer, a PartyRole subclass — but a **vendor's own record**, in
 * the tenant plane's `sales` store, and never the platform-plane
 * `PartyRole 'customer'` a storefront buyer plays. One person can be a
 * customer of two vendors on different terms, and neither vendor may read the
 * other's, so the two records are never linked.
 *
 * What it holds is the customer's **terms**: who they are for the fiscal
 * document, and the prices they were promised. What they owe is their
 * {@link CustomerAccount}, a second record moved only by the ledger, so a
 * save of this form can never write a stale balance over a sale.
 */
@entity({
  labelMember: 'name',
  domain: 'sales-management',
  key: 'customer',
  labelKey: 'entity:customer.label',
  pluralKey: 'entity:customer.plural',
})
export class Customer implements Entity {
  // #region properties
  #id?: EntityId;
  #name: string;
  #taxIdType: BuyerTaxIdType = 'cf';
  #taxId?: string;
  #phone?: string;
  #email?: string;
  #status: CustomerStatus = 'active';
  #prices?: readonly CustomerPrice[];
  #revision?: number;
  // #endregion

  constructor(name = '') {
    this.#name = name;
  }

  // #region accessors
  // Filterable: the till reads the customer a sale already names by its id.
  @accessor({ labelKey: 'entity:customer.fields.id', filterable: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** What the counter calls them; the till finds a customer by it. */
  @accessor({
    type: 'string',
    labelKey: 'entity:customer.fields.name',
    required: true,
    filterable: true,
    sortable: true,
  })
  get name(): string {
    return this.#name;
  }
  set name(value: string) {
    this.#name = value;
  }

  /** Whom a sale is documented to (ADR 0078 §6): NIT, CUI or consumidor final. */
  @accessor({
    type: 'enum',
    labelKey: 'entity:customer.fields.taxIdType',
    enumValues: BuyerTaxIdTypes,
    enumLabelKey: 'entity:customer.values.taxIdType',
    required: true,
  })
  get taxIdType(): BuyerTaxIdType {
    return this.#taxIdType;
  }
  set taxIdType(value: BuyerTaxIdType) {
    this.#taxIdType = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:customer.fields.taxId',
    filterable: true,
  })
  get taxId(): string | undefined {
    return this.#taxId;
  }
  set taxId(value: string | undefined) {
    this.#taxId = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:customer.fields.phone' })
  get phone(): string | undefined {
    return this.#phone;
  }
  set phone(value: string | undefined) {
    this.#phone = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:customer.fields.email' })
  get email(): string | undefined {
    return this.#email;
  }
  set email(value: string | undefined) {
    this.#email = value;
  }

  /** A retired customer sells nothing more; their statement stays readable. */
  @accessor({
    type: 'enum',
    labelKey: 'entity:customer.fields.status',
    enumValues: CustomerStatuses,
    enumTones: CustomerStatusTones,
    enumLabelKey: 'entity:customer.values.status',
    required: true,
    filterable: true,
  })
  get status(): CustomerStatus {
    return this.#status;
  }
  set status(value: CustomerStatus) {
    this.#status = value;
  }

  /**
   * The customer's own price per offering. Only `set-prices` writes it — each
   * row is checked against what the vendor publishes — and a save carries the
   * stored rows across. Absent, never `[]`, when there are none.
   */
  @accessor({
    type: 'composition',
    childType: () => CustomerPriceRow,
    labelKey: 'entity:customer.fields.prices',
    countLabelKey: 'entity:customer.counts.prices',
  })
  get prices(): readonly CustomerPrice[] | undefined {
    return this.#prices;
  }
  set prices(value: readonly CustomerPrice[] | undefined) {
    this.#prices = value;
  }

  @accessor({ type: 'revision', label: 'Revision' })
  get revision(): number | undefined {
    return this.#revision;
  }
  set revision(value: number | undefined) {
    this.#revision = value;
  }
  // #endregion
}
