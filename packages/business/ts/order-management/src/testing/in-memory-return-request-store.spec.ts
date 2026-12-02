import { Effect } from 'effect';
import { expect, it } from 'vitest';

import { makeInMemoryReturnRequestStore } from './in-memory-return-request-store.js';
import {
  aReturnRequest,
  describeReturnRequestStoreContract,
} from './return-request-store.contract.js';

describeReturnRequestStoreContract('the in-memory request store', () =>
  makeInMemoryReturnRequestStore(),
);

it('announces each move, as the outbox would', async () => {
  const store = makeInMemoryReturnRequestStore();
  await Effect.runPromise(store.open(aReturnRequest('rq-1')));
  await Effect.runPromise(
    store.decide('rq-1', { status: 'withdrawn', at: new Date() }),
  );

  expect(store.announced).toEqual([
    {
      name: 'order.return-requested',
      requestId: 'rq-1',
      status: 'requested',
      version: 1,
    },
    {
      name: 'order.return-request-decided',
      requestId: 'rq-1',
      status: 'withdrawn',
      version: 2,
    },
  ]);
});
