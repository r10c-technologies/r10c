import {
  describeEntityColumns,
  deserializeSingleEntity,
  serializeEntity,
} from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  DictionaryTermInvalid,
  dictionaryTermRefusal,
  refuseDictionaryTerm,
} from '../../failures/dictionary-term-failures.js';
import { DictionaryTerm } from './dictionary-term.entity.js';

const columns = () => describeEntityColumns(DictionaryTerm);

describe('DictionaryTerm', () => {
  it('serializes the shared code, its label, type, value set, unit and categories', () => {
    const term = new DictionaryTerm('threadDesignation', 'enum');
    term.id = 'term-1';
    term.label = { es: 'Rosca', en: 'Thread' };
    term.values = ['M6', 'M8'];
    term.appliesToCategories = ['category-fasteners'];

    expect(serializeEntity(DictionaryTerm, term)).toEqual({
      id: 'term-1',
      code: 'threadDesignation',
      label: { es: 'Rosca', en: 'Thread' },
      valueType: 'enum',
      values: ['M6', 'M8'],
      appliesToCategories: ['category-fasteners'],
    });
  });

  it('rebuilds itself from a stored record', async () => {
    const term = await Effect.runPromise(
      deserializeSingleEntity(DictionaryTerm, {
        id: 'term-2',
        code: 'length',
        label: { es: 'Largo' },
        valueType: 'number',
        values: [],
        unit: 'mm',
      }),
    );

    expect(term?.code).toBe('length');
    expect(term?.valueType).toBe('number');
    expect(term?.unit).toBe('mm');
    expect(term?.label).toEqual({ es: 'Largo' });
    expect(term?.appliesToCategories).toBeUndefined();
  });

  it('starts as a text term with no values', () => {
    const term = new DictionaryTerm();

    expect(term.code).toBe('');
    expect(term.valueType).toBe('string');
    expect(term.values).toEqual([]);
    expect(term.unit).toBeUndefined();
  });

  it('accepts the setters a repository writes back through', () => {
    const term = new DictionaryTerm();
    term.code = 'material';
    term.valueType = 'enum';
    term.values = ['acero'];
    term.unit = undefined;
    term.revision = 3;

    expect(term.code).toBe('material');
    expect(term.valueType).toBe('enum');
    expect(term.revision).toBe(3);
  });

  it('declares its members in reading order', () => {
    expect(columns().map(column => column.name)).toEqual([
      'id',
      'code',
      'label',
      'valueType',
      'values',
      'unit',
      'appliesToCategories',
      'revision',
    ]);
  });

  it('keeps the value set and the categories on the wire but out of the query allowlist', () => {
    for (const name of ['values', 'appliesToCategories']) {
      const column = columns().find(entry => entry.name === name);
      expect(column?.filterable).toBe(false);
      expect(column?.sortable).toBe(false);
    }
  });

  it('makes the code and the type findable', () => {
    const code = columns().find(column => column.name === 'code');
    expect(code?.filterable).toBe(true);
    expect(code?.required).toBe(true);
    expect(columns().find(c => c.name === 'valueType')?.filterable).toBe(true);
  });
});

describe('dictionaryTermRefusal', () => {
  const term = (
    patch: Partial<Pick<DictionaryTerm, 'code' | 'valueType' | 'values' | 'unit'>>,
  ) => ({
    code: 'material',
    valueType: 'enum' as const,
    values: ['acero', 'latón'] as readonly string[],
    unit: undefined as string | undefined,
    ...patch,
  });

  it('accepts a well-formed enum, number and text term', () => {
    expect(dictionaryTermRefusal(term({}))).toBeUndefined();
    expect(
      dictionaryTermRefusal(
        term({ code: 'length', valueType: 'number', values: [], unit: 'mm' }),
      ),
    ).toBeUndefined();
    expect(
      dictionaryTermRefusal(term({ valueType: 'string', values: [] })),
    ).toBeUndefined();
    expect(refuseDictionaryTerm(term({}))).toBeUndefined();
  });

  it.each([
    [{ code: 'Material' }, 'code'],
    [{ values: [] }, 'values'],
    [{ values: ['acero', ' '] }, 'values'],
    [{ values: ['Latón', 'laton'] }, 'repeatedValue'],
    [{ valueType: 'boolean' as const }, 'valuesOnNonEnum'],
    [{ unit: 'mm' }, 'unit'],
  ])('refuses %j as %s', (patch, problem) => {
    expect(dictionaryTermRefusal(term(patch))).toBe(problem);
    const failure = refuseDictionaryTerm(term(patch));
    expect(failure).toBeInstanceOf(DictionaryTermInvalid);
    expect(failure?.message).toBe(`dictionary term is refused: ${problem}`);
  });
});
