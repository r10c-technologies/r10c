import { isStoreFault } from '@entifix/core';
import { OUTBOX_COLLECTION } from '@entifix/mongo/transactions';
import {
  type ProductRatingStore,
  ProductRatingStoreTag,
} from '@r10c/business-ts-order-management';
import {
  aProductRating,
  describeProductRatingStoreContract,
} from '@r10c/business-ts-order-management/testing';
import { mongoCellWorld } from '@r10c/testing-cells/mongo';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  MongoProductRatingStoreLayer,
  PRODUCT_RATING_COLLECTION,
} from './product-rating-store.js';

const world = (seed: Record<string, Record<string, unknown>[]> = {}) => {
  const cell = mongoCellWorld(MongoProductRatingStoreLayer, {
    source: 'order',
    seed,
  });
  const run = <A, E>(use: (store: ProductRatingStore) => Effect.Effect<A, E>) =>
    cell.run(Effect.flatMap(ProductRatingStoreTag, use));
  return { fake: cell.fake, run };
};

describeProductRatingStoreContract('the Mongo rating store', () =>
  world().run(store => Effect.succeed(store)),
);

describe('the Mongo rating store', () => {
  it('announces each rating to the vendor, at the line’s version', async () => {
    const { fake, run } = world();

    await run(store => store.rate(aProductRating('x', 4)));
    await run(store => store.rate(aProductRating('x', 2)));

    const events = fake
      .read(OUTBOX_COLLECTION)
      .map(entry => entry['event'] as Record<string, unknown>);
    expect(events.map(event => [event['name'], event['version']])).toEqual([
      ['order.rated', 1],
      ['order.rated', 2],
    ]);
    expect(events[1]).toMatchObject({
      id: 'ord-1:x:2',
      aggregate: { type: 'product-rating', id: 'ord-1:x' },
      audience: [{ kind: 'organization', id: 'v-1' }],
      data: { id: 'ord-1:x', offeringId: 'x', vendorId: 'v-1', stars: 2 },
    });
    expect(fake.read(PRODUCT_RATING_COLLECTION)).toHaveLength(1);
  });

  it('reports a failed write as a store failure', async () => {
    const writes = world();
    writes.fake.failOn('updateOne', new Error('disk full'));
    expect(
      isStoreFault(
        await writes.run(store =>
          Effect.flip(store.rate(aProductRating('x', 3))),
        ),
      ),
    ).toBe(true);
  });

  it('answers a store failure when the outbox already holds the event', async () => {
    const { run } = world({ [OUTBOX_COLLECTION]: [{ eventId: 'ord-1:x:1' }] });
    expect(
      isStoreFault(
        await run(store => Effect.flip(store.rate(aProductRating('x', 3)))),
      ),
    ).toBe(true);
  });
});
