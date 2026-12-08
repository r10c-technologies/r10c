import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { OfferingHoldsTag } from '../../ports/offering-holds.js';
import { makeInMemoryPublishedCatalog } from '../../testing/in-memory-published-catalog.js';
import { ReleaseOfferingHoldUC } from './release-offering-hold.uc.js';

describe('ReleaseOfferingHoldUC', () => {
  it('releases through the port', async () => {
    const { holds, catalog } = makeInMemoryPublishedCatalog();
    await Effect.runPromise(
      catalog.apply('catalog.published', {
        offeringId: 'o-1',
        vendorId: 'acme',
        name: 'A mug',
        amount: 1,
        currency: 'GTQ',
        availableHint: true,
        publishedAt: '2026-12-07T10:00:00.000Z',
        specificationId: 's',
        specificationVersion: 1,
        saleUnit: 'UN',
        quantityStep: 1,
        quantityMinimum: 1,
        pricePer: 1,
      }),
    );
    const actor = { by: 'ada', at: new Date() };
    const held = await Effect.runPromise(
      holds.hold({ offeringId: 'o-1', reason: 'x' }, actor),
    );

    const released = await Effect.runPromise(
      ReleaseOfferingHoldUC.run(String(held.id), actor).pipe(
        Effect.provideService(OfferingHoldsTag, holds),
      ),
    );

    expect(released.status).toBe('released');
  });
});
