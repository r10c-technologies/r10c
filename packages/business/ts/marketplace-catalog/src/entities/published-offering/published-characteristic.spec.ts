import { describe, expect, it } from 'vitest';

import {
  PublishedCharacteristic,
  publishedCharacteristicOf,
} from './published-characteristic.js';

describe('PublishedCharacteristic', () => {
  it('starts empty, as text, and takes each member a store writes back', () => {
    const row = new PublishedCharacteristic();
    expect([row.code, row.label, row.value, row.valueType]).toEqual([
      '',
      '',
      '',
      'string',
    ]);
    row.code = 'length';
    row.label = 'Largo';
    row.value = '50';
    row.valueType = 'number';
    row.unit = 'mm';
    row.termCode = 'length';
    expect([row.code, row.label, row.value, row.valueType, row.unit, row.termCode]).toEqual([
      'length',
      'Largo',
      '50',
      'number',
      'mm',
      'length',
    ]);
  });

  it('is built from a resolved row, leaving out what it does not say', () => {
    const row = publishedCharacteristicOf({
      code: 'calibre',
      label: 'Calibre',
      value: '12',
      valueType: 'string',
    });
    expect(row).toBeInstanceOf(PublishedCharacteristic);
    expect([row.unit, row.termCode]).toEqual([undefined, undefined]);
    const termed = publishedCharacteristicOf({
      code: 'length',
      label: 'Largo',
      value: '50',
      valueType: 'number',
      unit: 'mm',
      termCode: 'length',
    });
    expect([termed.unit, termed.termCode]).toEqual(['mm', 'length']);
  });
});
