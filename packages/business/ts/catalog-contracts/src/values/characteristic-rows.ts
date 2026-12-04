import { accessor } from '@entifix/core';
import {
  type Characteristic,
  CHARACTERISTIC_VALUE_TYPES,
  type CharacteristicValue,
  type CharacteristicValueType,
} from '@r10c/business-ts-sales-vocabulary';

/**
 * One characteristic a specification version declares — a **value**, not an
 * entity: it has no id and no life outside the version that holds it, so a
 * release freezes it with the rest of the version
 * ([ADR 0014](../../../../../../docs/adr/0014-entity-specifications-and-the-characteristic-dictionary.md),
 * ADR 0079 §5).
 *
 * Declared here rather than in the catalog domain because the import's sheet
 * and the publication both read it.
 */
export class CharacteristicRow implements Characteristic {
  #code: string;
  #label: string;
  #valueType: CharacteristicValueType;
  #termId?: string;
  #choices?: string;
  #unit?: string;
  #required?: boolean;

  constructor(
    code = '',
    label = '',
    valueType: CharacteristicValueType = 'string',
  ) {
    this.#code = code;
    this.#label = label;
    this.#valueType = valueType;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic.fields.code',
    required: true,
  })
  get code(): string {
    return this.#code;
  }
  set code(value: string) {
    this.#code = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic.fields.label',
    required: true,
  })
  get label(): string {
    return this.#label;
  }
  set label(value: string) {
    this.#label = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:characteristic.fields.valueType',
    enumValues: CHARACTERISTIC_VALUE_TYPES,
    enumLabelKey: 'entity:characteristic.values.valueType',
    required: true,
  })
  get valueType(): CharacteristicValueType {
    return this.#valueType;
  }
  set valueType(value: CharacteristicValueType) {
    this.#valueType = value;
  }

  /**
   * The dictionary term this resolves to, a plain id into `catalog-reference`
   * — another slice's store. Present makes the value comparable across vendors
   * and facetable on the storefront; absent keeps it the vendor's own.
   */
  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic.fields.termId',
    references: { entity: 'catalog-reference:dictionary-term' },
  })
  get termId(): string | undefined {
    return this.#termId;
  }
  set termId(value: string | undefined) {
    this.#termId = value;
  }

  /** An enum's choices, comma-separated — a row is a flat string map. */
  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic.fields.choices',
  })
  get choices(): string | undefined {
    return this.#choices;
  }
  set choices(value: string | undefined) {
    this.#choices = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:characteristic.fields.unit' })
  get unit(): string | undefined {
    return this.#unit;
  }
  set unit(value: string | undefined) {
    this.#unit = value;
  }

  @accessor({
    type: 'boolean',
    labelKey: 'entity:characteristic.fields.required',
  })
  get required(): boolean | undefined {
    return this.#required;
  }
  set required(value: boolean | undefined) {
    this.#required = value;
  }
}

/** One value an offering states, by the characteristic's code. */
export class CharacteristicValueEntry implements CharacteristicValue {
  #code: string;
  #value: string;

  constructor(code = '', value = '') {
    this.#code = code;
    this.#value = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic-value.fields.code',
    required: true,
  })
  get code(): string {
    return this.#code;
  }
  set code(value: string) {
    this.#code = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic-value.fields.value',
    required: true,
  })
  get value(): string {
    return this.#value;
  }
  set value(value: string) {
    this.#value = value;
  }
}

/**
 * A characteristic as published: what the vendor called it and what this
 * offering holds, joined at publication from the pinned version and the
 * offering's values, so the storefront and an order line read one row.
 */
export interface PublishedCharacteristicValue {
  readonly code: string;
  readonly label: string;
  readonly value: string;
  readonly valueType: CharacteristicValueType;
  readonly unit?: string;
  readonly termId?: string;
}

/**
 * The published rows of an offering: each stated value beside the row that
 * declares it, in the specification's order. Absent when none is stated
 * (ADR 0049: an absent member is written absent).
 */
export const publishedCharacteristicsOf = (
  rows: readonly Characteristic[] | undefined,
  values: readonly CharacteristicValue[] | undefined,
): PublishedCharacteristicValue[] | undefined => {
  const stated = new Map(
    (values ?? []).map(({ code, value }) => [code, value]),
  );
  const published = (rows ?? []).flatMap(row => {
    const value = stated.get(row.code);
    if (value === undefined) return [];
    const unit = row.unit?.trim();
    return [
      {
        code: row.code,
        label: row.label.trim(),
        value,
        valueType: row.valueType,
        ...(unit === undefined || unit === '' ? {} : { unit }),
        ...(row.termId === undefined ? {} : { termId: row.termId }),
      },
    ];
  });
  return published.length === 0 ? undefined : published;
};

/**
 * A plain characteristic as the row class a composition stores: the
 * serializer reads a row through its accessors, so a plain object would
 * serialize as nothing.
 */
export const characteristicRowOf = (row: Characteristic): CharacteristicRow =>
  Object.assign(new CharacteristicRow(row.code, row.label, row.valueType), {
    ...(row.termId === undefined ? {} : { termId: row.termId }),
    ...(row.choices === undefined ? {} : { choices: row.choices }),
    ...(row.unit === undefined ? {} : { unit: row.unit }),
    ...(row.required === undefined ? {} : { required: row.required }),
  });

/** A plain value as the row class a composition stores. */
export const characteristicValueEntryOf = ({
  code,
  value,
}: CharacteristicValue): CharacteristicValueEntry =>
  new CharacteristicValueEntry(code, value);
