import type { Entity, EntityId, LocalizedText } from '@entifix/core';
import { accessor, entity } from '@entifix/core';
import {
  CHARACTERISTIC_VALUE_TYPES,
  type CharacteristicValueType,
} from '@r10c/business-ts-sales-vocabulary';

/**
 * One entry in the platform-owned characteristic vocabulary: a code, the values
 * it may take, and the unit they are in.
 *
 * This is what makes vendor-authored characteristics **comparable**, and it is
 * the answer to the obvious objection to letting vendors design their own
 * products. Free-form authoring leaves a vendor unblocked but not comparable —
 * two vendors' `talla` and `size` cannot share a facet, and a storefront filter
 * over them returns nothing useful. A term is the shared thing both may resolve
 * to.
 *
 * A vendor may **narrow** a term's value set, never widen it. Widening would let
 * one vendor redefine a term every other vendor is already classified under,
 * which is the same failure as a per-vendor category tree: the platform loses
 * the ability to merge.
 *
 * The vocabulary is meant to **grow from usage**, not to be designed up front —
 * the free-form codes that turn out to recur across tenants are the candidates
 * ([ADR 0014](../../../../../../docs/adr/0014-entity-specifications-and-the-characteristic-dictionary.md)).
 *
 * Platform plane, `catalog-reference` store — system-of-record, deliberately not
 * the `published-catalog` store beside it. Reference data is authored here;
 * the published catalog is a projection, and one store carries one `truth`.
 */
@entity({
  labelMember: 'code',
  domain: 'catalog-reference',
  key: 'dictionary-term',
  labelKey: 'entity:dictionary-term.label',
  pluralKey: 'entity:dictionary-term.plural',
})
export class DictionaryTerm implements Entity {
  // #region properties
  #id?: EntityId;
  #code: string;
  #label?: LocalizedText;
  #valueType: CharacteristicValueType;
  #values: readonly string[] = [];
  #unit?: string;
  #appliesToCategories?: readonly string[];
  #revision?: number;
  // #endregion

  // #region constructors
  constructor(code = '', valueType: CharacteristicValueType = 'string') {
    this.#code = code;
    this.#valueType = valueType;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:dictionary-term.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  /** The platform's name for the concept. Unique, and what a vendor resolves to. */
  @accessor({
    type: 'string',
    labelKey: 'entity:dictionary-term.fields.code',
    required: true,
    sortable: true,
    filterable: true,
  })
  get code(): string {
    return this.#code;
  }
  set code(value: string) {
    this.#code = value;
  }

  /**
   * What a person reads, per locale: "Rosca" / "Thread". The code is identity
   * and the label is presentation, so a term is named after the property it
   * measures and labelled with the word a shopper looks for (ADR 0014).
   */
  @accessor({
    type: 'localized',
    label: 'Label',
    labelKey: 'entity:dictionary-term.fields.label',
    required: true,
    filterable: false,
    sortable: false,
  })
  get label(): LocalizedText | undefined {
    return this.#label;
  }
  set label(value: LocalizedText | undefined) {
    this.#label = value;
  }

  /**
   * What the values are. Stated rather than inferred from an empty value set,
   * because a characteristic resolving to this term takes its type from here
   * and an `enum` with no values is a term nobody can use.
   */
  @accessor({
    type: 'enum',
    labelKey: 'entity:dictionary-term.fields.valueType',
    enumValues: CHARACTERISTIC_VALUE_TYPES,
    enumLabelKey: 'entity:characteristic.values.valueType',
    required: true,
    filterable: true,
  })
  get valueType(): CharacteristicValueType {
    return this.#valueType;
  }
  set valueType(value: CharacteristicValueType) {
    this.#valueType = value;
  }

  /**
   * The permitted value set. A **`scalarCollection`** — like
   * `Membership.roleIds` — never queryable, because member metadata is also the
   * server-side allowlist and an array compared as a scalar matches nothing.
   *
   * Only an `enum` term has values, and it must have at least one; the
   * storefront tokenizes only a value the term holds, so a vendor's choice
   * outside this set stays on its detail page and never joins the facet.
   */
  @accessor({
    type: 'scalarCollection',
    labelKey: 'entity:dictionary-term.fields.values',
  })
  get values(): readonly string[] {
    return this.#values;
  }
  set values(value: readonly string[]) {
    this.#values = value;
  }

  /**
   * The unit the values are in, when they have one. Part of the term rather
   * than of each vendor's characteristic, because two vendors quoting grams and
   * kilograms under one term is exactly the incomparability the dictionary
   * exists to remove.
   */
  @accessor({
    type: 'string',
    labelKey: 'entity:dictionary-term.fields.unit',
    filterable: true,
  })
  get unit(): string | undefined {
    return this.#unit;
  }
  set unit(value: string | undefined) {
    this.#unit = value;
  }

  /**
   * The categories whose products the term describes, as plain ids into
   * `ProductCategory` — the picker in the specification designer offers the
   * term to products in one of them, and the storefront shows its facet on
   * their listings. None means everywhere. Metadata, not hierarchy: codes stay
   * flat and the category tree can move under them.
   */
  @accessor({
    type: 'scalarCollection',
    labelKey: 'entity:dictionary-term.fields.appliesToCategories',
    references: { entity: 'catalog-reference:product-category' },
  })
  get appliesToCategories(): readonly string[] | undefined {
    return this.#appliesToCategories;
  }
  set appliesToCategories(value: readonly string[] | undefined) {
    this.#appliesToCategories = value;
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
