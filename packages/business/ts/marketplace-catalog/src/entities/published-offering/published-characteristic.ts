import { accessor } from '@entifix/core';
import {
  CHARACTERISTIC_VALUE_TYPES,
  type CharacteristicValueType,
  type ResolvedCharacteristic,
} from '@r10c/business-ts-sales-vocabulary';

/**
 * One characteristic as the storefront shows it: the vendor's label, the
 * value, its unit and — when the value is one its dictionary term holds —
 * that term's code, which is what labels it in the shopper's language and
 * makes it a facet (ADR 0014). A value, never addressed apart from the
 * offering that holds it.
 */
export class PublishedCharacteristic implements ResolvedCharacteristic {
  #code: string;
  #label: string;
  #value: string;
  #valueType: CharacteristicValueType;
  #unit?: string;
  #termCode?: string;

  constructor(
    code = '',
    label = '',
    value = '',
    valueType: CharacteristicValueType = 'string',
  ) {
    this.#code = code;
    this.#label = label;
    this.#value = value;
    this.#valueType = valueType;
  }

  @accessor({ type: 'string', labelKey: 'entity:characteristic.fields.code' })
  get code(): string {
    return this.#code;
  }
  set code(value: string) {
    this.#code = value;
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

  @accessor({
    type: 'string',
    labelKey: 'entity:characteristic.fields.termId',
  })
  get termCode(): string | undefined {
    return this.#termCode;
  }
  set termCode(value: string | undefined) {
    this.#termCode = value;
  }
}

/** A resolved characteristic as the row class the projection stores. */
export const publishedCharacteristicOf = (
  row: ResolvedCharacteristic,
): PublishedCharacteristic =>
  Object.assign(
    new PublishedCharacteristic(row.code, row.label, row.value, row.valueType),
    {
      ...(row.unit === undefined ? {} : { unit: row.unit }),
      ...(row.termCode === undefined ? {} : { termCode: row.termCode }),
    },
  );
