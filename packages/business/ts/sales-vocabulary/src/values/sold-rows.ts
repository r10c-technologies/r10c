import { accessor } from '@entifix/core';
import { Schema } from 'effect';

import {
  CHARACTERISTIC_VALUE_TYPES,
  type CharacteristicValueType,
  isCharacteristicValueType,
} from './characteristic';
import {
  VARIANT_AXES,
  type VariantAxis,
  type VariantValue,
  variantValuesOf,
} from './variant';

/**
 * A characteristic as an order line keeps it: the label it was shown under,
 * the value and its unit, copied at checkout from the publication the line was
 * priced from — so a receipt says what was bought after the offering changes
 * (ADR 0079 open question 2, ADR 0014).
 */
export const SoldCharacteristic = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  valueType: Schema.Literals(CHARACTERISTIC_VALUE_TYPES),
  unit: Schema.optionalKey(Schema.String),
});

export type SoldCharacteristic = typeof SoldCharacteristic.Type;

/**
 * The lines' copies from a published offering's characteristics: label,
 * value, type and unit, and nothing about the dictionary, which the order
 * never needs. Absent when it has none.
 */
export const soldCharacteristicsOf = (
  characteristics:
    | readonly {
        readonly label: string;
        readonly value: string;
        readonly valueType: CharacteristicValueType;
        readonly unit?: string | undefined;
      }[]
    | undefined,
): SoldCharacteristic[] | undefined =>
  characteristics === undefined || characteristics.length === 0
    ? undefined
    : characteristics.map(({ label, value, valueType, unit }) => ({
        label,
        value,
        valueType,
        ...(unit === undefined ? {} : { unit }),
      }));

/**
 * Here rather than in the order's domain because the order line and its
 * receipt both hold it, and a domain may reach the vocabulary but never
 * another domain. One row of a line's `characteristics` composition.
 */
export class SoldCharacteristicRow implements SoldCharacteristic {
  #label: string;
  #value: string;
  #valueType: CharacteristicValueType;
  #unit?: string;

  constructor(
    label = '',
    value = '',
    valueType: CharacteristicValueType = 'string',
  ) {
    this.#label = label;
    this.#value = value;
    this.#valueType = valueType;
  }

  @accessor({ type: 'string', labelKey: 'entity:characteristic.fields.label' })
  get label(): string {
    return this.#label;
  }
  set label(value: string) {
    this.#label = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic-value.fields.value',
  })
  get value(): string {
    return this.#value;
  }
  set value(value: string) {
    this.#value = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:characteristic.fields.valueType',
    enumValues: CHARACTERISTIC_VALUE_TYPES,
    enumLabelKey: 'entity:characteristic.values.valueType',
  })
  get valueType(): CharacteristicValueType {
    return this.#valueType;
  }
  set valueType(value: CharacteristicValueType) {
    this.#valueType = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:characteristic.fields.unit' })
  get unit(): string | undefined {
    return this.#unit;
  }
  set unit(value: string | undefined) {
    this.#unit = value;
  }
}

/** One row of a line's `variantValues`: the variant it was sold as. */
export class SoldVariantRow implements VariantValue {
  #axis: VariantAxis;
  #value: string;

  constructor(axis: VariantAxis = 'color', value = '') {
    this.#axis = axis;
    this.#value = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:variant-value.fields.axis',
    enumValues: VARIANT_AXES,
    enumLabelKey: 'entity:variant-value.values.axis',
  })
  get axis(): VariantAxis {
    return this.#axis;
  }
  set axis(value: VariantAxis) {
    this.#axis = value;
  }

  @accessor({ type: 'string', labelKey: 'entity:variant-value.fields.value' })
  get value(): string {
    return this.#value;
  }
  set value(value: string) {
    this.#value = value;
  }
}

/**
 * The characteristics and the variant a published record says it is sold as,
 * read from an untyped record — the till reads the projection over HTTP — and
 * each part absent when the record states none well formed.
 */
export const soldAsOf = (
  record: Readonly<Record<string, unknown>> | undefined,
): {
  readonly characteristics?: SoldCharacteristic[];
  readonly variantValues?: VariantValue[];
} => {
  const rows = Array.isArray(record?.['characteristics'])
    ? (record['characteristics'] as unknown[]).flatMap(row => {
        if (typeof row !== 'object' || row === null) return [];
        const { label, value, valueType, unit } = row as Record<string, unknown>;
        return typeof label === 'string' &&
          typeof value === 'string' &&
          isCharacteristicValueType(valueType)
          ? [{ label, value, valueType, ...(typeof unit === 'string' ? { unit } : {}) }]
          : [];
      })
    : [];
  const characteristics = soldCharacteristicsOf(rows);
  const variantValues = variantValuesOf(record?.['variantValues']);
  return {
    ...(characteristics === undefined ? {} : { characteristics }),
    ...(variantValues === undefined ? {} : { variantValues: [...variantValues] }),
  };
};
