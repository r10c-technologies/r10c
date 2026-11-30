import {
  AffinityMinOrdersTag,
  PurchaseAffinityTag,
} from '@r10c/business-ts-marketplace-catalog';
import { makeInMemoryPurchaseAffinity } from '@r10c/business-ts-marketplace-catalog/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { purchaseAffinityEndpoints } from './purchase-affinity-api.js';

describe('the purchase-affinity endpoint', () => {
  const [companions] = purchaseAffinityEndpoints;

  it('is a public read of one offering’s learned companions', () => {
    expect(companions.descriptor).toMatchObject({
      method: 'GET',
      path: '/api/purchase-affinity/:offeringId',
      guard: { kind: 'public' },
    });
  });

  it('answers the ids above the threshold, and no count', async () => {
    const affinity = makeInMemoryPurchaseAffinity();
    for (const orderId of ['o-1', 'o-2']) {
      await Effect.runPromise(
        affinity.placed(
          { consumer: 'c', eventId: orderId },
          { orderId, vendorId: 'acme', offeringIds: ['case', 'film'] },
        ),
      );
      await Effect.runPromise(
        affinity.paid({ consumer: 'p', eventId: orderId }, orderId),
      );
    }

    const answer = await Effect.runPromise(
      companions
        .handler({ params: { offeringId: 'case' } })
        .pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(PurchaseAffinityTag, affinity),
              Layer.succeed(AffinityMinOrdersTag, 2),
            ),
          ),
        ),
    );

    expect(answer).toEqual({ items: ['film'] });
  });
});
