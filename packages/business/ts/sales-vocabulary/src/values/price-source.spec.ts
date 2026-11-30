import { describe, expect, it } from 'vitest';

import { PriceSources } from './price-source.js';

describe('PriceSources', () => {
  it('names the list, a tier and the customer’s own price', () => {
    expect(PriceSources).toEqual(['list', 'tier', 'customer']);
  });
});
