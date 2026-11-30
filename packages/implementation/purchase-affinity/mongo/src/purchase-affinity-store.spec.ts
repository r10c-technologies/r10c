import { isStoreFault } from '@entifix/core';
import {
  type PurchaseAffinity,
  PurchaseAffinityTag,
} from '@r10c/business-ts-marketplace-catalog';
import { describePurchaseAffinityContract } from '@r10c/business-ts-marketplace-catalog/testing';
import { mongoCellWorld } from '@r10c/testing-cells/mongo';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  AFFINITY_ORDER_COLLECTION,
  AFFINITY_PAIR_COLLECTION,
  MongoPurchaseAffinityLayer,
} from './purchase-affinity-store.js';

const world = () => {
  const cell = mongoCellWorld(MongoPurchaseAffinityLayer, {
    source: 'marketplace',
  });
  const run = <A, E>(use: (store: PurchaseAffinity) => Effect.Effect<A, E>) =>
    cell.run(Effect.flatMap(PurchaseAffinityTag, use));
  return { ...cell, run };
};

describePurchaseAffinityContract('the Mongo cell', async () => {
  const { run } = world();
  // One world per subject: each port call runs in a fresh scope over the
  // same fake, which is where the state lives.
  return {
    placed: (claim, order) =>
      Effect.promise(() => run(store => store.placed(claim, order))),
    paid: (claim, orderId) =>
      Effect.promise(() => run(store => store.paid(claim, orderId))),
    cancelled: (claim, order) =>
      Effect.promise(() => run(store => store.cancelled(claim, order))),
    companionsOf: (offeringId, query) =>
      Effect.promise(() => run(store => store.companionsOf(offeringId, query))),
  };
});

const order = { orderId: 'o-1', vendorId: 'acme', offeringIds: ['a', 'b'] };

describe('the Mongo cell', () => {
  it('indexes one pair per direction, the read by count, and one record per order', async () => {
    const { fake, run } = world();
    await run(() => Effect.void);

    expect(
      fake.operations.filter(operation => operation.op === 'createIndex'),
    ).toHaveLength(3);
  });

  it('stores pairs and the order record without a buyer or a price, once paid', async () => {
    const { fake, run } = world();
    await run(store =>
      store.placed({ consumer: 'c', eventId: 'o-1:placed' }, order),
    );
    expect(fake.read(AFFINITY_PAIR_COLLECTION)).toEqual([]);
    await run(store =>
      store.paid({ consumer: 'p', eventId: 'pay#o-1' }, 'o-1'),
    );

    expect(fake.read(AFFINITY_ORDER_COLLECTION)).toEqual([
      expect.objectContaining({
        orderId: 'o-1',
        vendorId: 'acme',
        offeringIds: ['a', 'b'],
        state: 'counted',
      }),
    ]);
    expect(
      fake
        .read(AFFINITY_PAIR_COLLECTION)
        .map(({ offeringId, withOfferingId, count }) => [
          offeringId,
          withOfferingId,
          count,
        ]),
    ).toEqual([
      ['a', 'b', 1],
      ['b', 'a', 1],
    ]);
  });

  it('answers a driver failure as a store fault', async () => {
    const { fake, run } = world();

    for (const [operation, use] of [
      [
        'find',
        (store: PurchaseAffinity) =>
          Effect.asVoid(store.companionsOf('a', { minOrders: 1, limit: 8 })),
      ],
      [
        'findOne',
        (store: PurchaseAffinity) =>
          Effect.asVoid(store.placed({ consumer: 'c', eventId: 'x' }, order)),
      ],
      [
        'findOne',
        (store: PurchaseAffinity) =>
          Effect.asVoid(
            store.cancelled({ consumer: 'c', eventId: 'y' }, order.orderId),
          ),
      ],
    ] as const) {
      const failure = await run(store =>
        Effect.sync(() =>
          fake.failOnce(operation, new Error('connection reset')),
        ).pipe(Effect.andThen(Effect.flip(use(store)))),
      );
      expect(isStoreFault(failure)).toBe(true);
    }
  });
});
