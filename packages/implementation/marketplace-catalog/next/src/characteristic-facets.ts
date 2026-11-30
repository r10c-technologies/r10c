import { type EntityFacetCounterTag,facetCountsUCFactory } from '@entifix/business';
import type {
  EntifixFailure,
  EntityFacetValue,
  EntityLoadRequest,
  FilterGroup,
} from '@entifix/core';
import type { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import {
  characteristicToken,
  parseCharacteristicToken,
} from '@r10c/business-ts-sales-vocabulary';
import type { FacetDefinition } from '@r10c/utils-react-ui';
import { Effect } from 'effect';

/**
 * The listing's filter on characteristics (ADR 0014): `?ch=<term>:<value>`,
 * repeated. Values of one term are alternatives and terms are conjoined, so
 * "M6 or M8, and 50 mm" is `M6`/`M8` under one `in` and `length:50` under
 * another, each over the one filterable `characteristicTokens` member. A
 * value that is not a token is dropped rather than failing the page.
 */
export const characteristicCondition = (
  values: readonly string[],
): FilterGroup<PublishedOffering> => {
  const byTerm = new Map<string, string[]>();
  for (const value of values) {
    const token = parseCharacteristicToken(value);
    if (token === undefined) continue;
    byTerm.set(token.termCode, [...(byTerm.get(token.termCode) ?? []), value]);
  }
  return {
    operator: 'and',
    values: Array.from(byTerm.values()).map(tokens => ({
      property: 'characteristicTokens',
      operator: 'in',
      values: tokens,
    })),
  };
};

/** The tokens a choice list holds for one term. */
const ofTerm = (values: readonly string[], termCode: string) =>
  values.filter(value => parseCharacteristicToken(value)?.termCode === termCode);

/**
 * How many results each value of each term would keep, **with that term's own
 * choice left out** and every other filter in force — so picking M8 still
 * shows how many M6 there are. One count for the terms nobody picked from,
 * and one more per term with a choice. `withChoices` is the listing's filter
 * with a given set of characteristic choices; the shell builds it from its
 * own search state, so this module needs none of it.
 */
export const loadCharacteristicCounts = (
  chosen: readonly string[],
  termCodes: readonly string[],
  withChoices: (
    choices: readonly string[],
  ) => EntityLoadRequest<PublishedOffering>['filtering'],
): Effect.Effect<
  ReadonlyMap<string, readonly EntityFacetValue[]>,
  EntifixFailure,
  EntityFacetCounterTag
> => {
  const picked = termCodes.filter(code => ofTerm(chosen, code).length > 0);
  const count = (choices: readonly string[]) => {
    const filtering = withChoices(choices);
    return facetCountsUCFactory<PublishedOffering>([
      {
        member: 'characteristicTokens',
        ...(filtering === undefined ? {} : { filtering }),
      },
    ]).pipe(Effect.map(counts => counts['characteristicTokens'] ?? []));
  };
  return Effect.all(
    [
      count(chosen),
      ...picked.map(code =>
        count(chosen.filter(value => !ofTerm([value], code).length)),
      ),
    ],
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.map(([all = [], ...each]) => {
      const counted = new Map<string, readonly EntityFacetValue[]>();
      for (const code of termCodes) {
        const index = picked.indexOf(code);
        const source =
          index === -1 ? all : (each[index] as readonly EntityFacetValue[]);
        counted.set(
          code,
          source.filter(({ value }) => ofTerm([String(value)], code).length > 0),
        );
      }
      return counted;
    }),
  );
};

/** A term a listing may facet by, labelled in the shopper's language. */
export interface CharacteristicFacetTerm {
  readonly code: string;
  readonly label: string;
  readonly valueType: 'string' | 'number' | 'boolean' | 'enum';
  readonly unit?: string;
}

export interface CharacteristicFacetContext {
  readonly terms: readonly CharacteristicFacetTerm[];
  /** The listing's `ch` values. */
  readonly chosen: readonly string[];
  readonly counts: ReadonlyMap<string, readonly EntityFacetValue[]>;
  /** The address with the `ch` values replaced, every other filter kept. */
  readonly hrefWith: (choices: readonly string[]) => string;
  /** How a value reads: a yes/no in words, a number in the page's locale. */
  readonly valueLabel: (term: CharacteristicFacetTerm, value: string) => string;
}

/** Numbers by size, anything else as a person reads a list. */
const orderOf =
  (term: CharacteristicFacetTerm) =>
  (a: string, b: string): number =>
    term.valueType === 'number'
      ? Number(a) - Number(b)
      : a.localeCompare(b, 'es', { numeric: true });

/**
 * A checkbox group per term with something to choose: each value the results
 * hold, its count, and the link that toggles it. A chosen value stays listed
 * at `0` so it can be cleared. A term nothing in the results holds shows no
 * group, and a failed count shows none either — the filter still works from
 * the URL.
 */
export const characteristicFacets = ({
  terms,
  chosen,
  counts,
  hrefWith,
  valueLabel,
}: CharacteristicFacetContext): FacetDefinition[] =>
  terms.flatMap((term): FacetDefinition[] => {
    const counted = new Map(
      (counts.get(term.code) ?? []).map(({ value, count }) => [
        parseCharacteristicToken(String(value))?.value ?? '',
        count,
      ]),
    );
    for (const token of ofTerm(chosen, term.code)) {
      // `ofTerm` kept only tokens, so each parses.
      const { value } = parseCharacteristicToken(token) as { value: string };
      if (!counted.has(value)) counted.set(value, 0);
    }
    const values = Array.from(counted.keys()).sort(orderOf(term));
    if (values.length === 0) return [];
    return [
      {
        kind: 'checkbox',
        id: `ch-${term.code}`,
        label: term.label,
        options: values.map(value => {
          const token = characteristicToken(term.code, value);
          const selected = chosen.includes(token);
          return {
            label: valueLabel(term, value),
            count: counted.get(value) as number,
            selected,
            href: hrefWith(
              selected
                ? chosen.filter(one => one !== token)
                : [...chosen, token],
            ),
          };
        }),
      },
    ];
  });
