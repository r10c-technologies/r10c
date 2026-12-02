import { isStoreFault } from '@entifix/core';
import { OUTBOX_COLLECTION } from '@entifix/mongo/transactions';
import {
  type ReturnRequestStore,
  ReturnRequestStoreTag,
} from '@r10c/business-ts-order-management';
import {
  aReturnRequest,
  describeReturnRequestStoreContract,
} from '@r10c/business-ts-order-management/testing';
import { mongoCellWorld } from '@r10c/testing-cells/mongo';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { GROUP_COLLECTION } from './product-order-store.js';
import {
  MongoReturnRequestStoreLayer,
  RETURN_REQUEST_COLLECTION,
} from './return-request-store.js';

const world = (seed: Record<string, Record<string, unknown>[]> = {}) => {
  const cell = mongoCellWorld(MongoReturnRequestStoreLayer, {
    source: 'order',
    seed,
  });
  const run = <A, E>(use: (store: ReturnRequestStore) => Effect.Effect<A, E>) =>
    cell.run(Effect.flatMap(ReturnRequestStoreTag, use));
  return { fake: cell.fake, run };
};

describeReturnRequestStoreContract('the Mongo request store', () =>
  world().run(store => Effect.succeed(store)),
);

describe('the Mongo request store', () => {
  it("announces each move to the vendor and the buyer's open receipt", async () => {
    const { fake, run } = world({
      [GROUP_COLLECTION]: [{ id: 'grp-1', cancelDigest: 'digest-1' }],
    });

    await run(store => store.open(aReturnRequest('rq-1')));
    await run(store =>
      store.decide('rq-1', {
        status: 'accepted',
        at: new Date(),
        mode: 'counter',
        returnId: 'ret-1',
      }),
    );

    const events = fake
      .read(OUTBOX_COLLECTION)
      .map(entry => entry['event'] as Record<string, unknown>);
    expect(events.map(event => [event['name'], event['version']])).toEqual([
      ['order.return-requested', 1],
      ['order.return-request-decided', 2],
    ]);
    expect(events[1]).toMatchObject({
      aggregate: { type: 'return-request', id: 'rq-1' },
      audience: [
        { kind: 'organization', id: 'v-1' },
        { kind: 'flow', id: 'grp-1', digest: 'digest-1' },
      ],
      data: { status: 'accepted', mode: 'counter', returnId: 'ret-1' },
    });
    // The open marker leaves with the request's openness.
    expect(
      fake.read(RETURN_REQUEST_COLLECTION).map(doc => doc['openOrderId']),
    ).toEqual([undefined]);
  });

  it('announces to the vendor alone when the group holds no capability', async () => {
    const { fake, run } = world();

    await run(store => store.open(aReturnRequest('rq-1')));

    const [event] = fake
      .read(OUTBOX_COLLECTION)
      .map(entry => entry['event'] as Record<string, unknown>);
    expect(event?.['audience']).toEqual([{ kind: 'organization', id: 'v-1' }]);
    expect(event?.['data']).not.toHaveProperty('mode');
  });

  it('does not reopen an acceptance once another request opened on the order', async () => {
    const { run } = world();
    await run(store => store.open(aReturnRequest('rq-1')));
    await run(store =>
      store.decide('rq-1', {
        status: 'accepted',
        at: new Date(),
        mode: 'counter',
      }),
    );
    await run(store => store.open(aReturnRequest('rq-2')));

    expect(await run(store => store.reopen('rq-1'))).toBe(false);
  });

  it('reports what the driver failed as store failures', async () => {
    const reads = world();
    reads.fake.failOn('findOne', new Error('network down'));
    const lists = world();
    lists.fake.failOn('find', new Error('network down'));
    const writes = world();
    writes.fake.failOn('insertOne', new Error('disk full'));
    const moves = world();
    await moves.run(store => store.open(aReturnRequest('rq-1')));
    moves.fake.failOn('findOneAndUpdate', new Error('network down'));

    const failures = [
      await reads.run(store => Effect.flip(store.get('rq-1'))),
      await lists.run(store => Effect.flip(store.forOrders(['ord-1']))),
      await writes.run(store =>
        Effect.flip(store.open(aReturnRequest('rq-1'))),
      ),
      await moves.run(store =>
        Effect.flip(
          store.decide('rq-1', { status: 'withdrawn', at: new Date() }),
        ),
      ),
    ];

    expect(failures.map(isStoreFault)).toEqual([true, true, true, true]);
  });

  it('answers a store failure when the outbox already holds the event', async () => {
    const opens = world({ [OUTBOX_COLLECTION]: [{ eventId: 'rq-1:1' }] });
    const moves = world({ [OUTBOX_COLLECTION]: [{ eventId: 'rq-1:2' }] });
    await moves.run(store => store.open(aReturnRequest('rq-1')));

    const open = await opens.run(store =>
      Effect.flip(store.open(aReturnRequest('rq-1'))),
    );
    const move = await moves.run(store =>
      Effect.flip(
        store.decide('rq-1', { status: 'withdrawn', at: new Date() }),
      ),
    );

    expect([isStoreFault(open), isStoreFault(move)]).toEqual([true, true]);
  });
});
