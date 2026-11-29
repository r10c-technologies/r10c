import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';
import { PriceTierRow } from '@r10c/business-ts-catalog-contracts';
import {
  DEFAULT_PRICE_PER,
  type PricePer,
  type PriceTier,
} from '@r10c/business-ts-sales-vocabulary';

/**
 * A price attached to an offering.
 *
 * Separable from the offering on purpose — SID models it as its own entity so
 * one offering can be priced several ways at once: a list price and a
 * promotional one, a per-currency price, a recurring price beside a one-off.
 * Folding the amount into `ProductOffering` would make each of those a second
 * offering, which is the modelling mistake that turns a subscription into a new
 * catalog rather than a new price.
 *
 * That is exactly the extension named in BUSINESS-ARCHITECTURE's "how each
 * module extends": a recurring price here is a subscription, and a usage price
 * is a metered service, with no change to the offering.
 *
 * `amount` is an integer in the currency's **minor unit** — cents, not a float.
 * A binary float cannot represent 0.10 exactly, and money that is off by a
 * rounding error is money a settlement run has to reconcile by hand.
 *
 * The rating *function* is not here either: SID's `PricingLogicAlgorithm` models
 * the seam and not the behaviour, which is a port, and it is where promotions
 * land later. Tiers are not a rating function: they are data the price holds,
 * and `tieredPrice` reads them the same way everywhere (ADR 0082 §8).
 *
 * Tenant plane, `catalog` store.
 */
@entity({
  domain: 'product-configuration-management',
  key: 'product-offering-price',
  labelKey: 'entity:product-offering-price.label',
  pluralKey: 'entity:product-offering-price.plural',
})
export class ProductOfferingPrice implements Entity {
  // #region properties
  #id?: EntityId;
  #offeringId: string;
  #amount: number;
  #currency: string;
  #pricePer: PricePer = DEFAULT_PRICE_PER;
  #tiers?: readonly PriceTier[];
  #revision?: number;
  // #endregion

  // #region constructors
  constructor(offeringId = '', amount = 0, currency = '') {
    this.#offeringId = offeringId;
    this.#amount = amount;
    this.#currency = currency;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:product-offering-price.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /**
   * `sortable` as well as `filterable`, and the reason is a hard requirement
   * rather than a convenience: `defineRecordSearchSource` refuses a label member
   * that is not sortable, filterable **and** a string, and it refuses it at
   * module load — so a price surface declaring anything else fails the app at
   * boot. `amount` is a number and `currency` is not sortable, so this is the
   * only member of this entity that can name one of its records at all.
   */
  @accessor({
    references: { entity: 'product-configuration-management:product-offering' },
    type: 'string',
    labelKey: 'entity:product-offering-price.fields.offeringId',
    required: true,
    sortable: true,
    filterable: true,
  })
  get offeringId(): string {
    return this.#offeringId;
  }
  set offeringId(value: string) {
    this.#offeringId = value;
  }

  /** Minor units. `1050` with currency `EUR` is €10.50. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-offering-price.fields.amount',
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

  /**
   * ISO 4217, as a plain string rather than an enum: the closed sets in this
   * repo are the ones that select a storage boundary or a permission, and a
   * currency selects neither. Narrowing it would mean a platform release to
   * accept a vendor's currency.
   */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-offering-price.fields.currency',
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
   * How many whole units `amount` buys: `1`, `100` or `1000` (ADR 0082 §5).
   * Q7.50 the hundred is `amount: 750, pricePer: 100`, shown as it is quoted,
   * because a price below a centavo each cannot be written in minor units.
   *
   * A number rather than an `enum`, which entifix keeps to strings; a save
   * that names any other value is refused `pricePerInvalid`.
   */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-offering-price.fields.pricePer',
    required: true,
  })
  get pricePer(): PricePer {
    return this.#pricePer;
  }
  set pricePer(value: PricePer) {
    this.#pricePer = value;
  }

  /**
   * Where the price steps down by quantity (ADR 0082 §8): from each tier's
   * `from` on, the whole line is charged its `amount` for `pricePer` units.
   * Absent, never `[]`, when it has none.
   *
   * Only `set-price-tiers` writes it: a save carries the stored tiers across,
   * because a `from` means nothing without the offering's unit, and the
   * generic form has no way to show it.
   */
  @accessor({
    type: 'composition',
    childType: () => PriceTierRow,
    labelKey: 'entity:product-offering-price.fields.tiers',
    countLabelKey: 'entity:product-offering-price.counts.tiers',
  })
  get tiers(): readonly PriceTier[] | undefined {
    return this.#tiers;
  }
  set tiers(value: readonly PriceTier[] | undefined) {
    this.#tiers = value;
  }

  // The revision check (ADR 0079 §4, entifix 0032): an authored record states
  // the revision it read and a save is conditional on it. Server-owned but
  // client-visible, so neither `readonly` nor `hidden`; it presents as nothing.
  @accessor({ type: 'revision', label: 'Revision' })
  get revision(): number | undefined {
    return this.#revision;
  }
  set revision(value: number | undefined) {
    this.#revision = value;
  }
  // #endregion
}
