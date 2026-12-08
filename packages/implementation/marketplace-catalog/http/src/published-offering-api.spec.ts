import { describe, expect, it } from 'vitest';

import { publishedOfferingApi, SELLING } from './published-offering-api.js';

describe('the published-offering declaration', () => {
  it('serves the projection and its facet counts to anyone, and writes nothing', () => {
    expect(publishedOfferingApi.key).toBe('published-offering');
    expect(publishedOfferingApi.options).toEqual({
      verbs: ['list', 'get'],
      guard: { kind: 'public' },
      facets: true,
      where: SELLING,
    });
  });

  it('keeps every reader within what is on sale (ADR 0097, ADR 0099)', () => {
    expect(SELLING).toEqual({
      operator: 'and',
      values: [
        { property: 'vendorSuspended', operator: 'eq', value: false },
        { property: 'operatorHeld', operator: 'eq', value: false },
      ],
    });
  });
});
