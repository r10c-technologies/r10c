import { describe, expect, it } from 'vitest';

import { publishedVendorApi, SERVING } from './published-vendor-api.js';

describe('the published-vendor declaration', () => {
  it('serves the sellers’ names to anyone, never a suspended one, and writes nothing', () => {
    expect(publishedVendorApi.key).toBe('published-vendor');
    expect(publishedVendorApi.options).toEqual({
      verbs: ['list', 'get'],
      guard: { kind: 'public' },
      where: SERVING,
    });
    expect(SERVING.values).toEqual([
      { property: 'suspended', operator: 'eq', value: false },
    ]);
  });
});
