import { describe, expect, it } from 'vitest';

import {
  characteristicLines,
  characteristicValueText,
} from './characteristics.js';

const words = { yes: 'Sí', no: 'No' };

describe('characteristicValueText', () => {
  it('reads a yes/no in words, a number in the locale with its unit, and text as written', () => {
    expect(
      characteristicValueText(
        { valueType: 'boolean', value: 'true' },
        'es',
        words,
      ),
    ).toBe('Sí');
    expect(
      characteristicValueText(
        { valueType: 'boolean', value: 'false' },
        'es',
        words,
      ),
    ).toBe('No');
    expect(
      characteristicValueText(
        { valueType: 'number', value: '1.5', unit: 'mm' },
        'es',
        words,
      ),
    ).toBe('1,5 mm');
    expect(
      characteristicValueText({ valueType: 'enum', value: 'M8' }, 'es', words),
    ).toBe('M8');
  });
});

describe('characteristicLines', () => {
  it('labels a term-backed row by its term in the locale, any other by the vendor', () => {
    expect(
      characteristicLines(
        [
          {
            code: 'rosca',
            label: 'Rosca vendedor',
            value: 'M8',
            valueType: 'enum',
            termCode: 'threadDesignation',
          },
          {
            code: 'raro',
            label: 'Raro',
            value: 'x',
            valueType: 'string',
            termCode: 'gone',
          },
          {
            code: 'calibre',
            label: 'Calibre',
            value: '12 AWG',
            valueType: 'string',
          },
        ],
        [{ code: 'threadDesignation', label: { es: 'Rosca', en: 'Thread' } }],
        'en',
        words,
      ),
    ).toEqual([
      { label: 'Thread', value: 'M8' },
      { label: 'Raro', value: 'x' },
      { label: 'Calibre', value: '12 AWG' },
    ]);
    expect(characteristicLines(undefined, [], 'es', words)).toEqual([]);
  });
});
