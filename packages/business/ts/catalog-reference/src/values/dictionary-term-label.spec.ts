import { describe, expect, it } from 'vitest';

import { termAppliesTo, termLabel } from './dictionary-term-label.js';

describe('termLabel', () => {
  it('reads the locale, then falls back to the code', () => {
    expect(termLabel({ code: 'length', label: { es: 'Largo', en: 'Length' } }, 'en')).toBe('Length');
    expect(termLabel({ code: 'length', label: undefined }, 'es')).toBe('length');
  });
});

describe('termAppliesTo', () => {
  it('applies everywhere when it names nothing, and under what it names', () => {
    expect(termAppliesTo({ appliesToCategories: undefined }, ['c-1'])).toBe(true);
    expect(termAppliesTo({ appliesToCategories: [] }, [])).toBe(true);
    expect(termAppliesTo({ appliesToCategories: ['root'] }, ['root', 'screws'])).toBe(true);
    expect(termAppliesTo({ appliesToCategories: ['glass'] }, ['root', 'screws'])).toBe(false);
  });
});
