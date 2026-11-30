import { EntityFacetCounterTag } from '@entifix/business';
import { makeInMemoryFacetCounter } from '@entifix/testing-unit';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  characteristicCondition,
  characteristicFacets,
  loadCharacteristicCounts,
} from './characteristic-facets.js';
import { parseSearch, searchHref, searchRequest } from './search-query.js';

const context = { subtreeOf: (id: string) => [id] };

const screw = (id: string, tokens: string[]) =>
  Object.assign(new PublishedOffering(id, 'v-1', id), {
    id,
    characteristicTokens: tokens,
  });

const ROWS = [
  screw('s-1', ['threadDesignation:M6', 'length:25']),
  screw('s-2', ['threadDesignation:M8', 'length:25']),
  screw('s-3', ['threadDesignation:M8', 'length:50']),
  screw('s-4', []),
];

const countsFor = (chosen: string[]) => {
  const state = parseSearch({ ch: chosen }, 'es');
  return Effect.runPromise(
    loadCharacteristicCounts(state.ch, ['threadDesignation', 'length'], choices =>
      searchRequest({ ...state, ch: [...choices] }, context).filtering,
    ).pipe(
      Effect.provideService(EntityFacetCounterTag, makeInMemoryFacetCounter(ROWS)),
    ),
  );
};

describe('characteristicCondition', () => {
  it('ORs the values of one term and ANDs the terms, dropping what is no token', () => {
    expect(
      characteristicCondition([
        'threadDesignation:M6',
        'length:25',
        'threadDesignation:M8',
        'nonsense',
      ]),
    ).toEqual({
      operator: 'and',
      values: [
        {
          property: 'characteristicTokens',
          operator: 'in',
          values: ['threadDesignation:M6', 'threadDesignation:M8'],
        },
        { property: 'characteristicTokens', operator: 'in', values: ['length:25'] },
      ],
    });
  });

  it('is a URL parameter of the search', () => {
    const state = parseSearch({ ch: ['length:50'] }, 'es');
    expect(state.ch).toEqual(['length:50']);
    expect(searchHref('/es/search', state)).toBe('/es/search?ch=length%3A50');
  });
});

describe('loadCharacteristicCounts', () => {
  it('counts each term without its own choice, and the others under every choice', async () => {
    const counts = await countsFor(['threadDesignation:M8']);

    // The thread still shows M6: its own choice is left out of its count.
    expect(counts.get('threadDesignation')).toEqual([
      { value: 'threadDesignation:M8', count: 2 },
      { value: 'threadDesignation:M6', count: 1 },
    ]);
    // The length is counted among the M8 screws only.
    expect(counts.get('length')).toEqual([
      { value: 'length:25', count: 1 },
      { value: 'length:50', count: 1 },
    ]);
  });

  it('reads a counter that answers nothing for the member as no values', async () => {
    const counts = await Effect.runPromise(
      loadCharacteristicCounts([], ['length'], () => undefined).pipe(
        Effect.provideService(EntityFacetCounterTag, {
          count: () => Effect.succeed({}),
        } as unknown as typeof EntityFacetCounterTag.Service),
      ),
    );
    expect(counts.get('length')).toEqual([]);
  });

  it('counts everything when nothing is chosen', async () => {
    const counts = await countsFor([]);
    expect(counts.get('length')).toEqual([
      { value: 'length:25', count: 2 },
      { value: 'length:50', count: 1 },
    ]);
  });
});

describe('characteristicFacets', () => {
  const terms = [
    { code: 'threadDesignation', label: 'Rosca', valueType: 'enum' as const },
    { code: 'length', label: 'Largo', valueType: 'number' as const, unit: 'mm' },
    { code: 'power', label: 'Potencia', valueType: 'number' as const },
  ];

  it('offers each counted value, keeps a chosen one at zero, and links each toggle', () => {
    const facets = characteristicFacets({
      terms,
      chosen: ['threadDesignation:M8', 'length:100'],
      counts: new Map([
        [
          'threadDesignation',
          [
            { value: 'threadDesignation:M8', count: 2 },
            { value: 'threadDesignation:M6', count: 1 },
          ],
        ],
        [
          'length',
          [
            { value: 'length:50', count: 1 },
            { value: 'length:25', count: 1 },
          ],
        ],
      ]),
      hrefWith: choices => `?${choices.join('&')}`,
      valueLabel: (term, value) =>
        term.unit === undefined ? value : `${value} ${term.unit}`,
    });

    expect(facets).toEqual([
      {
        kind: 'checkbox',
        id: 'ch-threadDesignation',
        label: 'Rosca',
        options: [
          { label: 'M6', count: 1, selected: false, href: '?threadDesignation:M8&length:100&threadDesignation:M6' },
          { label: 'M8', count: 2, selected: true, href: '?length:100' },
        ],
      },
      {
        kind: 'checkbox',
        id: 'ch-length',
        label: 'Largo',
        options: [
          { label: '25 mm', count: 1, selected: false, href: '?threadDesignation:M8&length:100&length:25' },
          { label: '50 mm', count: 1, selected: false, href: '?threadDesignation:M8&length:100&length:50' },
          { label: '100 mm', count: 0, selected: true, href: '?threadDesignation:M8' },
        ],
      },
    ]);
  });

  it('reads a value that is no token as nothing', () => {
    const [facet] = characteristicFacets({
      terms: [terms[0] as (typeof terms)[0]],
      chosen: [],
      counts: new Map([['threadDesignation', [{ value: 'garbage', count: 3 }]]]),
      hrefWith: () => '',
      valueLabel: (_term, value) => value,
    });
    expect(facet).toMatchObject({ options: [{ label: '', count: 3 }] });
  });
});
