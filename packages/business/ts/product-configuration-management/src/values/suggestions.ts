import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * The most companions an offering names: one strip of cards on a product
 * page, not a catalog
 * ([ADR 0087](../../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md)).
 */
export const SUGGESTIONS_MAX = 4;

export const SuggestionProblems = [
  'tooMany',
  'self',
  'duplicate',
  'missing',
] as const;

export type SuggestionProblem = (typeof SuggestionProblems)[number];

/**
 * Companions that cannot be suggested: more than four, the offering itself,
 * one named twice, or one this catalog does not hold — another vendor's
 * offering is not in the caller's tenant catalog, so it is missing.
 */
export class SuggestionsInvalid extends Failure.invalid<SuggestionsInvalid>()(
  'SuggestionsInvalid',
  'suggestionsInvalid',
  { problem: Schema.Literals(SuggestionProblems) },
  { message: ({ problem }) => `suggestions are refused: ${problem}` },
) {}

/**
 * Why `ids` cannot be the companions of offering `id`, looking at the list
 * alone, or `undefined`. Whether each exists is the catalog's to say. An
 * empty list is legal: it clears the suggestions.
 */
export const suggestionsShapeRefusal = (
  id: string,
  ids: readonly string[],
): SuggestionProblem | undefined => {
  if (ids.length > SUGGESTIONS_MAX) return 'tooMany';
  if (ids.includes(id)) return 'self';
  return new Set(ids).size === ids.length ? undefined : 'duplicate';
};
