import { describe, expect, it } from 'vitest';

import { sheetLocale } from './sheet-locale.js';

describe('a sales sheet’s locale', () => {
  it('is English for English and Spanish for anything else', () => {
    expect(sheetLocale('en')).toBe('en');
    expect(sheetLocale('es')).toBe('es');
    expect(sheetLocale('fr')).toBe('es');
  });
});
