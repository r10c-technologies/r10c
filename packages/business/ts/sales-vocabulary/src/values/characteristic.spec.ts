import { describe, expect, it } from 'vitest';

import {
  canonicalNumber,
  type Characteristic,
  CharacteristicsIncomplete,
  CharacteristicsInvalid,
  characteristicsRefusal,
  characteristicToken,
  CharacteristicValuesInvalid,
  characteristicValuesOf,
  choicesOf,
  isCharacteristicValueType,
  MAX_CHARACTERISTICS,
  missingCharacteristics,
  parseCharacteristicToken,
  resolveCharacteristics,
} from './characteristic.js';

const thread: Characteristic = {
  code: 'threadDesignation',
  label: 'Rosca',
  valueType: 'enum',
  termId: 'term-thread',
  choices: 'M6, M8, , M10',
  required: true,
};
const length: Characteristic = {
  code: 'length',
  label: 'Largo',
  valueType: 'number',
  unit: 'mm',
};
const galvanized: Characteristic = {
  code: 'galvanized',
  label: 'Galvanizado',
  valueType: 'boolean',
};
const finish: Characteristic = {
  code: 'finish',
  label: 'Acabado',
  valueType: 'string',
};

describe('characteristic value types', () => {
  it('narrows a known type', () => {
    expect(isCharacteristicValueType('enum')).toBe(true);
    expect(isCharacteristicValueType('date')).toBe(false);
    expect(isCharacteristicValueType(3)).toBe(false);
  });
});

describe('choicesOf', () => {
  it('trims and drops empties, in order', () => {
    expect(choicesOf(' M6, M8,,M10 ')).toEqual(['M6', 'M8', 'M10']);
    expect(choicesOf(undefined)).toEqual([]);
  });
});

describe('characteristicsRefusal', () => {
  const free = (row: Partial<Characteristic>): Characteristic => ({
    ...finish,
    ...row,
  });

  it('accepts a well-formed list, and an empty one', () => {
    expect(
      characteristicsRefusal([thread, length, galvanized, finish]),
    ).toBeUndefined();
    expect(characteristicsRefusal([])).toBeUndefined();
  });

  it.each([
    [
      Array.from({ length: MAX_CHARACTERISTICS + 1 }, (_, index) =>
        free({ code: `c${String(index)}` }),
      ),
      { problem: 'tooMany' },
    ],
    [[free({ code: 'Thread' })], { problem: 'code', code: 'Thread' }],
    [[free({ code: 'thread-size' })], { problem: 'code', code: 'thread-size' }],
    [[finish, finish], { problem: 'repeatedCode', code: 'finish' }],
    [[free({ label: '  ' })], { problem: 'label', code: 'finish' }],
    [[free({ label: 'x'.repeat(61) })], { problem: 'label', code: 'finish' }],
    [
      [free({ valueType: 'date' as 'string' })],
      { problem: 'valueType', code: 'finish' },
    ],
    [
      [free({ valueType: 'enum', choices: ' , ' })],
      { problem: 'choices', code: 'finish' },
    ],
    [
      [free({ valueType: 'enum', choices: 'x'.repeat(61) })],
      { problem: 'choices', code: 'finish' },
    ],
    [
      [
        free({
          valueType: 'enum',
          choices: Array.from({ length: 51 }, (_, i) => `v${String(i)}`).join(
            ',',
          ),
        }),
      ],
      { problem: 'choices', code: 'finish' },
    ],
    [
      [free({ valueType: 'enum', choices: 'Café, cafe' })],
      { problem: 'repeatedChoice', code: 'finish' },
    ],
    [[free({ choices: 'a' })], { problem: 'choicesOnNonEnum', code: 'finish' }],
    [[free({ unit: 'mm' })], { problem: 'unit', code: 'finish' }],
    [
      [{ ...length, termId: 'term-length' }],
      { problem: 'unit', code: 'length' },
    ],
    [[{ ...length, unit: 'x'.repeat(11) }], { problem: 'unit', code: 'length' }],
  ])('refuses %j', (rows, refusal) => {
    expect(characteristicsRefusal(rows)).toEqual(refusal);
  });

  it('has a failure per refusal', () => {
    expect(
      new CharacteristicsInvalid({ problem: 'code', characteristic: 'X' }).message,
    ).toBe('characteristics are refused: code');
  });
});

describe('canonicalNumber', () => {
  it.each([
    ['12,50', '12.5'],
    ['012.0', '12'],
    ['0', '0'],
    ['-0.0', '0'],
    ['-3,25', '-3.25'],
    [' 7 ', '7'],
  ])('reads %s as %s', (text, canonical) => {
    expect(canonicalNumber(text)).toBe(canonical);
  });

  it.each(['', 'abc', '1e3', '1.2.3', '1.1234567'])('refuses %j', text => {
    expect(canonicalNumber(text)).toBeUndefined();
  });
});

describe('characteristicValuesOf', () => {
  const rows = [thread, length, galvanized, finish];

  it('stores each value canonically, in the specification order, dropping blanks', () => {
    expect(
      characteristicValuesOf(rows, [
        { code: 'finish', value: ' zincado ' },
        { code: 'galvanized', value: 'true' },
        { code: 'length', value: '50,0' },
        { code: 'threadDesignation', value: 'm8' },
        { code: 'galvanized', value: '' },
      ]),
    ).toEqual({ problem: 'repeatedCode', code: 'galvanized' });
    expect(
      characteristicValuesOf(rows, [
        { code: 'finish', value: ' zincado ' },
        { code: 'galvanized', value: 'true' },
        { code: 'length', value: '50,0' },
        { code: 'threadDesignation', value: 'm8' },
      ]),
    ).toEqual({
      values: [
        { code: 'threadDesignation', value: 'M8' },
        { code: 'length', value: '50' },
        { code: 'galvanized', value: 'true' },
        { code: 'finish', value: 'zincado' },
      ],
    });
    expect(
      characteristicValuesOf(rows, [{ code: 'length', value: '  ' }]),
    ).toEqual({ values: [] });
  });

  it.each([
    [{ code: 'colour', value: 'x' }, 'unknownCode'],
    [{ code: 'finish', value: 'x'.repeat(81) }, 'tooLong'],
    [{ code: 'length', value: 'long' }, 'notNumber'],
    [{ code: 'galvanized', value: 'yes' }, 'notBoolean'],
    [{ code: 'threadDesignation', value: 'M12' }, 'notAChoice'],
  ])('refuses %j as %s', (value, problem) => {
    expect(characteristicValuesOf(rows, [value])).toEqual({
      problem,
      code: value.code,
    });
  });

  it('has a failure', () => {
    expect(
      new CharacteristicValuesInvalid({ problem: 'blank', characteristic: 'x' }).message,
    ).toBe('characteristic values are refused: blank');
  });
});

describe('missingCharacteristics', () => {
  it('names the required ones with no value', () => {
    expect(missingCharacteristics([thread, length], undefined)).toEqual([
      'threadDesignation',
    ]);
    expect(
      missingCharacteristics(
        [thread],
        [{ code: 'threadDesignation', value: 'M6' }],
      ),
    ).toEqual([]);
    expect(
      new CharacteristicsIncomplete({ codes: ['a', 'b'] }).message,
    ).toBe('required characteristics have no value: a, b');
  });
});

describe('characteristic tokens', () => {
  it('round-trips', () => {
    const token = characteristicToken('threadDesignation', 'M8');
    expect(token).toBe('threadDesignation:M8');
    expect(parseCharacteristicToken(token)).toEqual({
      termCode: 'threadDesignation',
      value: 'M8',
    });
    expect(parseCharacteristicToken('length:12.5')).toEqual({
      termCode: 'length',
      value: '12.5',
    });
  });

  it.each([':x', 'x:', 'nocolon', 'Bad:x'])('refuses %j', token => {
    expect(parseCharacteristicToken(token)).toBeUndefined();
  });
});

describe('resolveCharacteristics', () => {
  const terms = new Map([
    [
      'term-thread',
      {
        id: 'term-thread',
        code: 'threadDesignation',
        valueType: 'enum' as const,
        values: ['M6', 'M8'],
      },
    ],
    [
      'term-length',
      {
        id: 'term-length',
        code: 'length',
        valueType: 'number' as const,
        values: [],
        unit: 'mm',
      },
    ],
    [
      'term-galv',
      { id: 'term-galv', code: 'galvanized', valueType: 'boolean' as const, values: [] },
    ],
  ]);

  it('tokenizes a value its term holds, in the term spelling, with the term unit', () => {
    expect(
      resolveCharacteristics(
        [
          { code: 'rosca', label: 'Rosca', value: 'm8', valueType: 'enum', termId: 'term-thread' },
          { code: 'largo', label: 'Largo', value: '50', valueType: 'number', termId: 'term-length' },
          { code: 'galv', label: 'Galv', value: 'true', valueType: 'boolean', termId: 'term-galv' },
          { code: 'otra', label: 'Otra', value: 'M8', valueType: 'enum', termId: 'term-thread' },
        ],
        terms,
      ),
    ).toEqual({
      rows: [
        { code: 'rosca', label: 'Rosca', value: 'M8', valueType: 'enum', termCode: 'threadDesignation' },
        { code: 'largo', label: 'Largo', value: '50', valueType: 'number', unit: 'mm', termCode: 'length' },
        { code: 'galv', label: 'Galv', value: 'true', valueType: 'boolean', termCode: 'galvanized' },
        { code: 'otra', label: 'Otra', value: 'M8', valueType: 'enum', termCode: 'threadDesignation' },
      ],
      tokens: ['threadDesignation:M8', 'length:50', 'galvanized:true'],
    });
  });

  it('keeps a widened value, a mismatched type, an unknown term and a free-form row as details', () => {
    expect(
      resolveCharacteristics(
        [
          { code: 'rosca', label: 'Rosca', value: 'M12', valueType: 'enum', termId: 'term-thread' },
          { code: 'largo', label: 'Largo', value: '5', valueType: 'string', termId: 'term-length' },
          { code: 'x', label: 'X', value: 'y', valueType: 'string', termId: 'term-gone' },
          { code: 'calibre', label: 'Calibre', value: '12 AWG', valueType: 'string', unit: 'AWG' },
        ],
        terms,
      ),
    ).toEqual({
      rows: [
        { code: 'rosca', label: 'Rosca', value: 'M12', valueType: 'enum' },
        { code: 'largo', label: 'Largo', value: '5', valueType: 'string' },
        { code: 'x', label: 'X', value: 'y', valueType: 'string' },
        { code: 'calibre', label: 'Calibre', value: '12 AWG', valueType: 'string', unit: 'AWG' },
      ],
      tokens: [],
    });
  });
});
