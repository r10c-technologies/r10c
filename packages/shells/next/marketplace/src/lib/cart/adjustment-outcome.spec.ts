import { describe, expect, it } from 'vitest';

import {
  adjustmentOutcomeOf,
  applyingOrderOf,
  isAdjustmentOutcome,
} from './adjustment-outcome';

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

describe('the order an acceptance is applying', () => {
  const orders = [
    { orderId: 'a', adjustment: { status: 'proposed' } },
    { orderId: 'b', adjustment: { status: 'proposed' } },
    { orderId: 'c' },
  ];
  const accepted = { outcome: 'accepted', flowId: 'f' } as const;

  it('is the one order the flow applies to, never another seller’s', () => {
    expect(
      applyingOrderOf(orders, { ...accepted, orderId: 'a' })?.orderId,
    ).toBe('a');
    expect(
      applyingOrderOf(orders, { ...accepted, orderId: 'b' })?.orderId,
    ).toBe('b');
  });

  it('is none once applied, without a flow, or for another answer', () => {
    expect(
      applyingOrderOf([{ orderId: 'a', adjustment: { status: 'applied' } }], {
        ...accepted,
        orderId: 'a',
      }),
    ).toBeUndefined();
    expect(
      applyingOrderOf(orders, { ...accepted, orderId: 'c' }),
    ).toBeUndefined();
    expect(
      applyingOrderOf(orders, { outcome: 'accepted', orderId: 'a' }),
    ).toBeUndefined();
    expect(
      applyingOrderOf(orders, {
        outcome: 'rejected',
        flowId: 'f',
        orderId: 'a',
      }),
    ).toBeUndefined();
    expect(
      applyingOrderOf([{ orderId: 'a', adjustment: { status: 'accepted' } }], {
        ...accepted,
        orderId: 'a',
      })?.orderId,
    ).toBe('a');
  });
});
