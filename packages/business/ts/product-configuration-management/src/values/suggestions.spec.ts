import { describe, expect, it } from 'vitest';

import {
  SUGGESTIONS_MAX,
  SuggestionsInvalid,
  suggestionsShapeRefusal,
} from './suggestions.js';

describe('suggestionsShapeRefusal', () => {
  it('accepts no companion, which clears them, and up to the most', () => {
    expect(suggestionsShapeRefusal('a', [])).toBeUndefined();
    expect(suggestionsShapeRefusal('a', ['b', 'c', 'd', 'e'])).toBeUndefined();
  });

  it.each([
    ['tooMany', Array.from({ length: SUGGESTIONS_MAX + 1 }, (_, i) => `o${i}`)],
    ['self', ['b', 'a']],
    ['duplicate', ['b', 'b']],
  ] as const)('refuses %s', (problem, ids) => {
    expect(suggestionsShapeRefusal('a', ids)).toBe(problem);
  });

  it('answers the catalog key as its code', () => {
    const failure = new SuggestionsInvalid({ problem: 'missing' });
    expect([failure.code, failure.message]).toEqual([
      'suggestionsInvalid',
      'suggestions are refused: missing',
    ]);
  });
});
