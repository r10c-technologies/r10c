import { Effect } from 'effect';
import { expect, it } from 'vitest';

import { makeInMemoryProductRatingStore } from './in-memory-product-rating-store.js';
import {
  aProductRating,
  describeProductRatingStoreContract,
} from './product-rating-store.contract.js';

describeProductRatingStoreContract(
  'in-memory',
  () => makeInMemoryProductRatingStore().store,
);

it('announces each rating at the version it was written', async () => {
  const { store, announced } = makeInMemoryProductRatingStore();
  await Effect.runPromise(store.rate(aProductRating('x', 4)));
  await Effect.runPromise(store.rate(aProductRating('x', 1)));
  expect(announced).toEqual([
    { name: 'order.rated', ratingId: 'ord-1:x', stars: 4, version: 1 },
    { name: 'order.rated', ratingId: 'ord-1:x', stars: 1, version: 2 },
  ]);
});
