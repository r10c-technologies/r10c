import { describe, expect, it } from 'vitest';

import {
  payoutStatusFor,
  runStatusFor,
  VendorPayoutStatusTones,
} from './vendor-payout-status.js';

describe('a payout’s first status', () => {
  it('is owed when positive, and carried when nothing or less', () => {
    expect([
      payoutStatusFor(1),
      payoutStatusFor(0),
      payoutStatusFor(-5),
    ]).toEqual(['pending', 'carried', 'carried']);
    expect(VendorPayoutStatusTones.disbursed).toBe('success');
  });
});

describe('a run’s status', () => {
  it('is paid once nothing in it is owed', () => {
    expect(runStatusFor(['pending', 'carried'])).toBe('calculated');
    expect(runStatusFor(['disbursed', 'carried', 'netted'])).toBe('paid');
    expect(runStatusFor([])).toBe('paid');
  });
});
