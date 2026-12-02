import { describe, expect, it } from 'vitest';

import { openingStatusOf, pickupIdOf } from './shipping-direction.js';

describe('a shipment direction', () => {
  it('opens a delivery awaiting dispatch and a return awaiting its pickup', () => {
    expect(openingStatusOf({ direction: 'outbound' })).toBe(
      'awaiting-dispatch',
    );
    expect(openingStatusOf({ direction: 'return' })).toBe('awaiting-pickup');
  });

  it('names a pickup by its return', () => {
    expect(pickupIdOf('r-1')).toBe('return-r-1');
  });
});
