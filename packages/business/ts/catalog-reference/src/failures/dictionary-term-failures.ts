import { Failure, foldText } from '@entifix/core';
import { Schema } from 'effect';

import type { DictionaryTerm } from '../entities/dictionary-term';

export const DictionaryTermProblems = [
  'code',
  'values',
  'repeatedValue',
  'valuesOnNonEnum',
  'unit',
] as const;

export type DictionaryTermProblem = (typeof DictionaryTermProblems)[number];

/**
 * A term that cannot be recorded: a code that is not camelCase ASCII, an enum
 * with no values or one named twice, values on a term that is not an enum, or
 * a unit on a term that is not a number (ADR 0014).
 */
export class DictionaryTermInvalid extends Failure.invalid<DictionaryTermInvalid>()(
  'DictionaryTermInvalid',
  'dictionaryTermInvalid',
  { problem: Schema.Literals(DictionaryTermProblems) },
  { message: ({ problem }) => `dictionary term is refused: ${problem}` },
) {}

/** Matches a characteristic's code, which a term-backed one copies. */
const CODE = /^[a-z][a-zA-Z0-9]{0,39}$/;

/** What is wrong with a term as written, or `undefined` when nothing is. */
export const dictionaryTermRefusal = (
  term: Pick<DictionaryTerm, 'code' | 'valueType' | 'values' | 'unit'>,
): DictionaryTermProblem | undefined => {
  if (!CODE.test(term.code)) return 'code';
  const values = term.values.map(value => value.trim());
  if (term.valueType === 'enum') {
    if (values.length === 0 || values.some(value => value.length === 0))
      return 'values';
    if (new Set(values.map(foldText)).size !== values.length)
      return 'repeatedValue';
  } else if (values.length > 0) return 'valuesOnNonEnum';
  if ((term.unit ?? '').trim() !== '' && term.valueType !== 'number')
    return 'unit';
  return undefined;
};

/** The same rule as an effect a write path runs before it saves. */
export const refuseDictionaryTerm = (
  term: Pick<DictionaryTerm, 'code' | 'valueType' | 'values' | 'unit'>,
) => {
  const problem = dictionaryTermRefusal(term);
  return problem === undefined
    ? undefined
    : new DictionaryTermInvalid({ problem });
};
