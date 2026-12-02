import { describe, expect, it } from 'vitest';

import { ReturnRequestReasons } from './return-request-reason.js';

describe('why a buyer asks for a return (ADR 0090 §1)', () => {
  it('is a closed set the storefront offers and order-service checks', () => {
    expect(ReturnRequestReasons).toEqual([
      'damaged',
      'wrong-item',
      'not-needed',
      'other',
    ]);
  });
});
