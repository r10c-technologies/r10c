import { serializeEntity } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { OfferingHold } from './offering-hold.entity.js';

describe('OfferingHold', () => {
  it('is held until released, and serializes what the screens read', () => {
    const hold = new OfferingHold('o-1', 'counterfeit');
    expect(hold.status).toBe('held');
    hold.id = 'h-1';
    hold.offeringName = 'A mug';
    hold.vendorId = 'acme';
    hold.heldAt = new Date('2026-12-07T10:00:00.000Z');
    hold.heldBy = 'ada';
    hold.status = 'released';
    hold.releasedAt = new Date('2026-12-07T11:00:00.000Z');
    hold.releasedBy = 'ada';
    hold.offeringId = 'o-2';
    hold.reason = 'resolved';

    expect(serializeEntity(OfferingHold, hold)).toMatchObject({
      id: 'h-1',
      offeringId: 'o-2',
      offeringName: 'A mug',
      vendorId: 'acme',
      reason: 'resolved',
      status: 'released',
      heldBy: 'ada',
      releasedBy: 'ada',
    });
  });
});
