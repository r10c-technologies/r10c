import { type Locale, localize } from '@entifix/core';

import type { DictionaryTerm } from '../entities/dictionary-term';

/** A term's label in `locale`, falling back to its code (ADR 0014). */
export const termLabel = (
  term: Pick<DictionaryTerm, 'code' | 'label'>,
  locale: Locale,
): string =>
  (term.label === undefined ? undefined : localize(term.label, locale)) ??
  term.code;

/**
 * Whether a term describes products of a category: it names none, so it
 * applies everywhere, or it names the category or one above it — a term for
 * "Ferretería" describes every screw under it.
 */
export const termAppliesTo = (
  term: Pick<DictionaryTerm, 'appliesToCategories'>,
  trail: readonly string[],
): boolean => {
  const named = term.appliesToCategories ?? [];
  return named.length === 0 || named.some(id => trail.includes(id));
};
