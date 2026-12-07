import { describe, expect, it } from 'vitest';

import { driftsOf, inOrganization } from './stock-drift.js';

describe('stock drift', () => {
  it('names the organization a drift was found in', () => {
    const drift = {
      offeringId: 'o-1',
      expected: { onHand: 1, reserved: 0 },
      actual: { onHand: 0, reserved: 0 },
    };

    expect(inOrganization('org-a', [drift])).toEqual([
      { organizationId: 'org-a', ...drift },
    ]);
  });

  it('finds nothing when the counters add up to the ledger', () => {
    expect(
      driftsOf(
        [{ offeringId: 'o-1', onHand: 7, reserved: 2 }],
        [
          { offeringId: 'o-1', quantity: 10 },
          { offeringId: 'o-1', quantity: -3 },
        ],
        [{ offeringId: 'o-1', quantity: 2 }],
      ),
    ).toEqual([]);
  });

  it('names each item that disagrees, an item missing, and one with no ledger', () => {
    expect(
      driftsOf(
        [
          { offeringId: 'o-1', onHand: 9, reserved: 0 },
          { offeringId: 'o-3', onHand: 4, reserved: 0 },
        ],
        [
          { offeringId: 'o-1', quantity: 10 },
          { offeringId: 'o-2', quantity: 5 },
        ],
        [{ offeringId: 'o-1', quantity: 1 }],
      ),
    ).toEqual([
      {
        offeringId: 'o-1',
        expected: { onHand: 10, reserved: 1 },
        actual: { onHand: 9, reserved: 0 },
      },
      {
        offeringId: 'o-2',
        expected: { onHand: 5, reserved: 0 },
        actual: { onHand: 0, reserved: 0 },
      },
      {
        offeringId: 'o-3',
        expected: { onHand: 0, reserved: 0 },
        actual: { onHand: 4, reserved: 0 },
      },
    ]);
  });
});
