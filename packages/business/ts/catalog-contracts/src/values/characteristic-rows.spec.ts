import { describeChildColumns, serializeEntity } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import {
  CharacteristicRow,
  characteristicRowOf,
  CharacteristicValueEntry,
  characteristicValueEntryOf,
  publishedCharacteristicsOf,
} from './characteristic-rows.js';

const plain = (row: object) =>
  Object.fromEntries(
    [
      'code',
      'label',
      'valueType',
      'termId',
      'choices',
      'unit',
      'required',
      'value',
    ]
      .map(key => [key, (row as Record<string, unknown>)[key]])
      .filter(([, value]) => value !== undefined),
  );

describe('CharacteristicRow', () => {
  it('declares its members as a flat row the detail grid can draw', () => {
    expect(describeChildColumns(CharacteristicRow).map(c => c.name)).toEqual([
      'code',
      'label',
      'valueType',
      'termId',
      'choices',
      'unit',
      'required',
    ]);
  });

  it('starts as a text characteristic and takes every member', () => {
    const row = new CharacteristicRow();
    expect([row.code, row.label, row.valueType]).toEqual(['', '', 'string']);

    const built = characteristicRowOf({
      code: 'length',
      label: 'Largo',
      valueType: 'number',
      termId: 'term-length',
      choices: undefined,
      unit: 'mm',
      required: true,
    });
    expect(built).toBeInstanceOf(CharacteristicRow);
    expect(plain(built)).toEqual({
      code: 'length',
      label: 'Largo',
      valueType: 'number',
      termId: 'term-length',
      unit: 'mm',
      required: true,
    });
    built.choices = 'a, b';
    built.code = 'width';
    built.label = 'Ancho';
    built.valueType = 'enum';
    expect([built.code, built.label, built.valueType, built.choices]).toEqual([
      'width',
      'Ancho',
      'enum',
      'a, b',
    ]);
    expect(
      plain(
        characteristicRowOf({
          code: 'c',
          label: 'C',
          valueType: 'enum',
          choices: 'x',
        }),
      ),
    ).toEqual({ code: 'c', label: 'C', valueType: 'enum', choices: 'x' });
  });
});

describe('CharacteristicValueEntry', () => {
  it('is a code and a value', () => {
    const entry = characteristicValueEntryOf({ code: 'length', value: '50' });
    expect(entry).toBeInstanceOf(CharacteristicValueEntry);
    entry.value = '60';
    entry.code = 'width';
    expect(plain(entry)).toEqual({ code: 'width', value: '60' });
    expect([
      new CharacteristicValueEntry().code,
      new CharacteristicValueEntry().value,
    ]).toEqual(['', '']);
    expect(
      describeChildColumns(CharacteristicValueEntry).map(c => c.name),
    ).toEqual(['code', 'value']);
  });
});

describe('publishedCharacteristicsOf', () => {
  it('joins each stated value to its row, in the row order', () => {
    expect(
      publishedCharacteristicsOf(
        [
          { code: 'a', label: ' A ', valueType: 'string', unit: '  ' },
          {
            code: 'b',
            label: 'B',
            valueType: 'number',
            unit: 'mm',
            termId: 't',
          },
          { code: 'c', label: 'C', valueType: 'boolean' },
        ],
        [
          { code: 'b', value: '2' },
          { code: 'a', value: 'x' },
          { code: 'z', value: 'gone' },
        ],
      ),
    ).toEqual([
      { code: 'a', label: 'A', value: 'x', valueType: 'string' },
      {
        code: 'b',
        label: 'B',
        value: '2',
        valueType: 'number',
        unit: 'mm',
        termId: 't',
      },
    ]);
  });

  it('is absent when nothing is stated or nothing is declared', () => {
    expect(publishedCharacteristicsOf(undefined, undefined)).toBeUndefined();
    expect(
      publishedCharacteristicsOf(
        [{ code: 'a', label: 'A', valueType: 'string' }],
        [],
      ),
    ).toBeUndefined();
  });

  it('serializes as part of an owner through its accessors', () => {
    const row = characteristicRowOf({
      code: 'a',
      label: 'A',
      valueType: 'string',
    });
    expect(
      serializeEntity(CharacteristicRow as never, row as never),
    ).toMatchObject({
      code: 'a',
    });
  });
});
