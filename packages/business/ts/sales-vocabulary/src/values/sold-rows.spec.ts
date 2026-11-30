import { describe, expect, it } from 'vitest';

import {
  soldAsOf,
  SoldCharacteristicRow,
  soldCharacteristicsOf,
  SoldVariantRow,
} from './sold-rows.js';

describe('soldCharacteristicsOf', () => {
  it('keeps label, value, type and unit, and is absent for none', () => {
    expect(
      soldCharacteristicsOf([
        { label: 'Largo', value: '50', valueType: 'number', unit: 'mm' },
        { label: 'Rosca', value: 'M8', valueType: 'enum' },
      ]),
    ).toEqual([
      { label: 'Largo', value: '50', valueType: 'number', unit: 'mm' },
      { label: 'Rosca', value: 'M8', valueType: 'enum' },
    ]);
    expect(soldCharacteristicsOf([])).toBeUndefined();
    expect(soldCharacteristicsOf(undefined)).toBeUndefined();
  });
});

describe('the sold rows', () => {
  it('start empty and take each member', () => {
    const row = new SoldCharacteristicRow();
    expect([row.label, row.value, row.valueType, row.unit]).toEqual(['', '', 'string', undefined]);
    row.label = 'Largo';
    row.value = '50';
    row.valueType = 'number';
    row.unit = 'mm';
    expect([row.label, row.value, row.valueType, row.unit]).toEqual(['Largo', '50', 'number', 'mm']);

    const variant = new SoldVariantRow();
    expect([variant.axis, variant.value]).toEqual(['color', '']);
    variant.axis = 'size';
    variant.value = 'M';
    expect([variant.axis, variant.value]).toEqual(['size', 'M']);
  });
});

describe('soldAsOf', () => {
  it('reads the well-formed characteristics and variant of a record', () => {
    expect(
      soldAsOf({
        characteristics: [
          { label: 'Largo', value: '50', valueType: 'number', unit: 'mm', termCode: 'length' },
          { label: 'Rosca', value: 'M8', valueType: 'enum' },
          { label: 1, value: 'x', valueType: 'string' },
          null,
        ],
        variantValues: [{ axis: 'color', value: 'Negro' }],
      }),
    ).toEqual({
      characteristics: [
        { label: 'Largo', value: '50', valueType: 'number', unit: 'mm' },
        { label: 'Rosca', value: 'M8', valueType: 'enum' },
      ],
      variantValues: [{ axis: 'color', value: 'Negro' }],
    });
    expect(soldAsOf(undefined)).toEqual({});
    expect(soldAsOf({ characteristics: 'x', variantValues: [] })).toEqual({});
  });
});
