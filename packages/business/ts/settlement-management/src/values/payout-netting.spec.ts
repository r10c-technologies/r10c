import { describe, expect, it } from 'vitest';

import { netCarried } from './payout-netting.js';

describe('netting carried payouts into a run', () => {
  it('takes every carried debt in the same currency, and leaves the rest', () => {
    expect(
      netCarried({ amount: 100, currency: 'GTQ' }, [
        { id: 'p-1', amount: -30, currency: 'GTQ' },
        { id: 'p-2', amount: 0, currency: 'GTQ' },
        { id: 'p-3', amount: -50, currency: 'USD' },
      ]),
    ).toEqual({ amount: 70, netted: ['p-1', 'p-2'] });
  });
});
