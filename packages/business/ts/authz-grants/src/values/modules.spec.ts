import { describe, expect, it } from 'vitest';

import { MODULES } from './modules.js';

describe('MODULES', () => {
  it('names each domain once, and none an operator owns', () => {
    const domains = MODULES.map(module => module.domain);

    expect(new Set(domains).size).toBe(domains.length);
    expect(domains).not.toContain('catalog-reference');
  });
});
