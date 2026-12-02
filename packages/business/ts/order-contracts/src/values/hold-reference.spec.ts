import { describe, expect, it } from 'vitest';

import { holdReferenceOf } from './hold-reference.js';

describe('a hold’s reference (ADR 0092 §4)', () => {
  it('names the hold by its checkout and its line', () => {
    expect(holdReferenceOf('g-1', 'cable')).toBe('g-1:cable');
  });
});
