import { describe, expect, it } from 'vitest';

import { adjustmentOutcomeOf, isAdjustmentOutcome } from './adjustment-outcome';

describe('an answer to an adjustment (ADR 0092 §3)', () => {
  it('narrows a query param to the closed set', () => {
    expect(isAdjustmentOutcome('accepted')).toBe(true);
    expect(isAdjustmentOutcome('<script>')).toBe(false);
  });

  it('reads what order-service answered', () => {
    expect(adjustmentOutcomeOf('accepted', 202, {})).toBe('accepted');
    expect(adjustmentOutcomeOf('rejected', 200, {})).toBe('rejected');
    expect(
      adjustmentOutcomeOf('accepted', 409, { code: 'noAdjustmentProposed' }),
    ).toBe('noAdjustmentProposed');
    expect(adjustmentOutcomeOf('accepted', 401, { code: 'other' })).toBe(
      'failed',
    );
    expect(adjustmentOutcomeOf('accepted', 500, 'oops')).toBe('failed');
    expect(adjustmentOutcomeOf('accepted', undefined, undefined)).toBe(
      'failed',
    );
  });
});
