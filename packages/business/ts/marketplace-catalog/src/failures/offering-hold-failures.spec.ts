import { describe, expect, it } from 'vitest';

import {
  HoldNotInForce,
  OfferingAlreadyHeld,
  OfferingNotListed,
} from './offering-hold-failures.js';

describe('the hold refusals (ADR 0099)', () => {
  it('each names its code, and what it refused', () => {
    expect(
      [
        new OfferingNotListed({ offeringId: 'o-1' }),
        new OfferingAlreadyHeld({ offeringId: 'o-1' }),
        new HoldNotInForce({ holdId: 'h-1' }),
      ].map(failure => [failure.code, failure.message]),
    ).toEqual([
      ['offeringNotListed', 'offering o-1 is not listed'],
      ['offeringAlreadyHeld', 'offering o-1 is already held'],
      ['holdNotInForce', 'hold h-1 is no longer in force'],
    ]);
  });
});
