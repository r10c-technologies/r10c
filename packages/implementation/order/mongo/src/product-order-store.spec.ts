import { isStoreFault, serializeEntity } from '@entifix/core';
import {
  COMMAND_INBOX_COLLECTION,
  OUTBOX_COLLECTION,
} from '@entifix/mongo/transactions';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  CheckoutGroup,
  CheckoutGroupStoreTag,
  GroupTotal,
  OrderItem,
  ProductOrder,
  ProductOrderStoreTag,
  ProductReturn,
  returnLineOf,
} from '@r10c/business-ts-order-management';
import {
  describeProductOrderStoreContract,
  type OrderStores,
} from '@r10c/business-ts-order-management/testing';
import { mongoCellWorld } from '@r10c/testing-cells/mongo';
import { Effect } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  GROUP_COLLECTION,
  MongoOrderStoresLayer,
  ORDER_COLLECTION,
  RETURN_COLLECTION,
} from './product-order-store.js';

type Fake = ReturnType<typeof makeFakeMongoDb>;

const world = (seed: Record<string, Record<string, unknown>[]> = {}) => {
  const cell = mongoCellWorld(MongoOrderStoresLayer, { source: 'order', seed });
  const run = <A, E>(use: (stores: OrderStores) => Effect.Effect<A, E>) =>
    cell.run(
      Effect.flatMap(
        Effect.all({
          orders: ProductOrderStoreTag,
          groups: CheckoutGroupStoreTag,
        }),
        use,
      ),
    );
  return { fake: cell.fake, bus: cell.bus, run };
};

describeProductOrderStoreContract('the Mongo stores', () =>
  world().run(stores => Effect.succeed(stores)),
);

const GROUP = 'grp-1';

const aGroup = () =>
  Object.assign(new CheckoutGroup(), { id: GROUP, buyerId: 'buyer-1' });

const anOrder = (id: string) =>
  Object.assign(new ProductOrder('buyer-1'), {
    id,
    vendorId: 'v-1',
    groupId: GROUP,
    paymentMethod: 'card',
    status: 'pending',
    items: [new OrderItem('o-1', 'Lámpara Aurora', 2, 10, 'GTQ')],
  });

const eventsOf = (fake: Fake) =>
  fake
    .read(OUTBOX_COLLECTION)
    .map(entry => entry['event'] as { name: string; audience: unknown });

const statusOf = (fake: Fake, id: string) =>
  fake.read(ORDER_COLLECTION).find(doc => doc['id'] === id)?.['status'];

/** A group with one pending order in it. */
const placed = async (run: ReturnType<typeof world>['run']) => {
  await run(({ groups }) => groups.open(aGroup(), undefined));
  await run(({ orders }) => orders.place(anOrder('ord-1'), undefined));
};

describe('placing an order', () => {
  it('writes it, announces order.placed to its buyer and its one vendor, and drains it', async () => {
    const { fake, bus, run } = world();

    await placed(run);

    expect(statusOf(fake, 'ord-1')).toBe('pending');
    expect(eventsOf(fake)).toEqual([
      expect.objectContaining({
        name: 'order.placed',
        audience: [
          { kind: 'party', id: 'buyer-1' },
          { kind: 'organization', id: 'v-1' },
        ],
      }),
    ]);
    expect(bus.published.map(event => event.name)).toEqual(['order.placed']);
    // Nothing personal rides an order event: the contact is the group's
    // alone (ADR 0076 §1).
    expect(JSON.stringify(bus.published)).not.toMatch(
      /contact|email|phone|destination|addressLine/,
    );
  });

  it('refuses a duplicate that remembers no order, and a group duplicate that remembers none', async () => {
    const { run } = world({
      [COMMAND_INBOX_COLLECTION]: [
        { commandId: 'c-ghost', claimedAt: 'then' },
        { commandId: 'g-ghost', claimedAt: 'then' },
      ],
      [GROUP_COLLECTION]: [{ id: GROUP }],
    });

    const order = await run(({ orders }) =>
      Effect.flip(orders.place(anOrder('ord-1'), 'c-ghost')),
    );
    const group = await run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), 'g-ghost')),
    );

    expect(isStoreFault(order)).toBe(true);
    expect(isStoreFault(group)).toBe(true);
  });

  it('gives up after five numbers in a row are taken, and treats any other duplicate as a fault', async () => {
    const taken = Object.assign(new Error('E11000 duplicate key'), {
      code: 11000,
      keyPattern: { number: 1 },
    });
    const numbers = world();
    await numbers.run(({ groups }) => groups.open(aGroup(), undefined));
    numbers.fake.failOn('insertOne', taken);
    const ids = world();
    ids.fake.failOn(
      'insertOne',
      Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: { id: 1 },
      }),
    );

    const order = await numbers.run(({ orders }) =>
      Effect.flip(orders.place(anOrder('ord-1'), undefined)),
    );
    const group = await numbers.run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), undefined)),
    );
    const sameId = await ids.run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), undefined)),
    );

    expect(isStoreFault(order)).toBe(true);
    expect(isStoreFault(group)).toBe(true);
    expect(isStoreFault(sameId)).toBe(true);
  });

  it('reads a taken number from the message when the server names no key pattern', async () => {
    const w = world();
    // An older server answers a collision with its message alone.
    w.fake.failOn(
      'insertOne',
      Object.assign(
        new Error(
          'E11000 duplicate key error collection: order.checkout-group index: number_1 dup key: { number: "G-1" }',
        ),
        { code: 11000 },
      ),
    );

    const group = await w.run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), undefined)),
    );

    // Redrawn as a taken number every time, then given up on as a fault.
    expect(isStoreFault(group)).toBe(true);
  });

  it('reports writes and reads the driver failed as store failures', async () => {
    const writes = world();
    await writes.run(({ groups }) => groups.open(aGroup(), undefined));
    writes.fake.failOn('insertOne', new Error('disk full'));
    const reads = world();
    reads.fake.failOn('findOne', new Error('network down'));
    const lists = world();
    lists.fake.failOn('find', new Error('network down'));

    const write = await writes.run(({ orders }) =>
      Effect.flip(orders.place(anOrder('ord-1'), undefined)),
    );
    const open = await writes.run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), undefined)),
    );
    const read = await reads.run(({ orders }) => Effect.flip(orders.get('x')));
    const group = await reads.run(({ groups }) => Effect.flip(groups.get('x')));
    const placeFails = world();
    placeFails.fake.failOn('updateOne', new Error('network down'));
    const place = await placeFails.run(({ orders }) =>
      Effect.flip(orders.place(anOrder('ord-1'), undefined)),
    );
    const list = await lists.run(({ orders }) =>
      Effect.flip(orders.forGroup(GROUP)),
    );

    for (const failure of [write, open, read, group, place, list]) {
      expect(isStoreFault(failure)).toBe(true);
    }
  });

  it('reports a stored record that will not read back as a store failure', async () => {
    const { run } = world({
      [COMMAND_INBOX_COLLECTION]: [
        { commandId: 'c-bad', claimedAt: 'then', replay: { record: 'nope' } },
        { commandId: 'g-bad', claimedAt: 'then', replay: { record: 'nope' } },
      ],
      [GROUP_COLLECTION]: [{ id: GROUP }],
    });

    const order = await run(({ orders }) =>
      Effect.flip(orders.place(anOrder('ord-z'), 'c-bad')),
    );
    const group = await run(({ groups }) =>
      Effect.flip(groups.open(aGroup(), 'g-bad')),
    );

    expect(isStoreFault(order)).toBe(true);
    expect(isStoreFault(group)).toBe(true);
  });
});

describe('moving an order', () => {
  it('announces order.cancelled when a dispatched parcel is closed cancelled', async () => {
    const { fake, run } = world();
    await placed(run);

    await run(({ orders }) => orders.move('ord-1', 'confirm', undefined));
    await run(({ orders }) =>
      orders.move('ord-1', 'mark-dispatched', undefined),
    );
    const closed = await run(({ orders }) =>
      orders.move('ord-1', 'close-cancelled', 'cmd-1'),
    );

    expect(closed?.status).toBe('cancelled');
    expect(eventsOf(fake).map(event => event.name)).toEqual([
      'order.placed',
      'order.dispatched',
      'order.cancelled',
    ]);
  });

  it('announces a dispatch and a delivery to the buyer’s open receipt too, by its digest', async () => {
    const { fake, run } = world();
    await run(({ groups }) =>
      groups.open(
        Object.assign(aGroup(), { cancelDigest: 'digest-1' }),
        undefined,
      ),
    );
    await run(({ orders }) => orders.place(anOrder('ord-1'), undefined));

    await run(({ orders }) => orders.move('ord-1', 'confirm', undefined));
    const shipped = await run(({ orders }) =>
      orders.move('ord-1', 'mark-dispatched', undefined, {
        courierName: 'Mensajería',
        trackingNumber: 'G-1',
        trackingUrl: '',
      }),
    );
    await run(({ orders }) =>
      orders.move('ord-1', 'close-fulfilled', undefined),
    );

    expect(shipped).toMatchObject({ trackingNumber: 'G-1' });
    const announced = eventsOf(fake).slice(1);
    expect(announced.map(event => event.name)).toEqual([
      'order.dispatched',
      'order.fulfilled',
    ]);
    for (const event of announced) {
      expect(event.audience).toEqual([
        { kind: 'party', id: 'buyer-1' },
        { kind: 'organization', id: 'v-1' },
        { kind: 'flow', id: GROUP, digest: 'digest-1' },
      ]);
    }
  });

  it('announces a dispatch to the vendor alone when the group holds no digest', async () => {
    const { fake, run } = world();
    await placed(run);

    await run(({ orders }) => orders.move('ord-1', 'confirm', undefined));
    await run(({ orders }) =>
      orders.move('ord-1', 'mark-dispatched', undefined),
    );

    expect(eventsOf(fake).at(-1)?.audience).toEqual([
      { kind: 'party', id: 'buyer-1' },
      { kind: 'organization', id: 'v-1' },
    ]);
  });

  it('applies an adjustment to its own lines, moves only its currency’s total, and announces it to the buyer’s receipt', async () => {
    const { fake, run } = world();
    await run(({ groups }) =>
      groups.open(
        Object.assign(aGroup(), {
          cancelDigest: 'digest-1',
          totals: [new GroupTotal(40, 'GTQ'), new GroupTotal(7, 'USD')],
        }),
        undefined,
      ),
    );
    await run(({ orders }) =>
      orders.place(
        Object.assign(anOrder('ord-1'), {
          currency: 'GTQ',
          totalAmount: 40,
          items: [
            new OrderItem('o-1', 'Cable', 2, 10, 'GTQ'),
            new OrderItem('o-2', 'Lámpara', 1, 20, 'GTQ'),
          ],
        }),
        undefined,
      ),
    );
    await run(({ orders }) =>
      orders.awaitPayment('ord-1', new Date(), undefined),
    );
    await run(({ orders }) =>
      orders.proposeAdjustment('ord-1', {
        id: 'adj-1',
        lines: [],
        totalAmount: 45,
        proposedBy: 'staff-1',
        proposedAt: new Date(),
      }),
    );
    await run(({ orders }) =>
      orders.moveAdjustment('ord-1', {
        adjustmentId: 'adj-1',
        from: 'proposed',
        to: 'accepted',
        at: new Date(),
      }),
    );

    const applied = await run(({ orders }) =>
      orders.applyAdjustment('ord-1', {
        adjustmentId: 'adj-1',
        linesRevision: 0,
        lines: [
          {
            itemIndex: 0,
            quantity: 3,
            lineTotal: 25,
            taxableBase: 22,
            taxAmount: 3,
            taxRate: 1200,
          },
        ],
        netAmount: 40,
        taxAmount: 5,
        totalAmount: 45,
      }),
    );

    expect(applied?.items.map(item => item.quantity)).toEqual([3, 1]);
    expect(
      fake.read(GROUP_COLLECTION).find(doc => doc['id'] === GROUP)?.['totals'],
    ).toEqual([
      { amount: 45, currency: 'GTQ' },
      { amount: 7, currency: 'USD' },
    ]);
    expect(eventsOf(fake).at(-1)).toMatchObject({
      name: 'order.adjusted',
      audience: [
        { kind: 'party', id: 'buyer-1' },
        { kind: 'organization', id: 'v-1' },
        { kind: 'flow', id: GROUP, digest: 'digest-1' },
      ],
    });
  });

  it('reports a move the driver failed as a store failure', async () => {
    const { fake, run } = world();
    await placed(run);
    fake.failOn('findOneAndUpdate', new Error('network down'));

    const error = await run(({ orders }) =>
      Effect.flip(orders.move('ord-1', 'confirm', undefined)),
    );

    expect(isStoreFault(error)).toBe(true);
  });
});

describe('a cancellation', () => {
  it('releases a claim from a confirmed order back to confirmed', async () => {
    const { fake, run } = world();
    await placed(run);
    await run(({ orders }) => orders.move('ord-1', 'confirm', undefined));
    await run(({ orders }) => orders.claimCancellation('ord-1', undefined));

    expect(await run(({ orders }) => orders.releaseCancellation('ord-1'))).toBe(
      true,
    );
    expect(statusOf(fake, 'ord-1')).toBe('confirmed');
  });

  it('settles a claimed order, announcing order.cancelled', async () => {
    const { fake, run } = world();
    await placed(run);
    await run(({ orders }) =>
      orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        'ord-1',
        '2026-10-26T10:00:00.000Z',
      ),
    );
    await run(({ orders }) => orders.claimCancellation('ord-1', undefined));

    await run(({ orders }) => orders.settleCancellation('ord-1', 's-1'));

    expect(statusOf(fake, 'ord-1')).toBe('cancelled');
    expect(eventsOf(fake).map(event => event.name)).toContain(
      'order.cancelled',
    );
  });

  it('reports a release, a removal and a group removal the driver failed as store failures', async () => {
    const { fake, run } = world();
    await placed(run);
    fake.failOn('updateOne', new Error('network down'));
    fake.failOn('deleteOne', new Error('network down'));

    const release = await run(({ orders }) =>
      Effect.flip(orders.releaseCancellation('ord-1')),
    );
    const remove = await run(({ orders }) =>
      Effect.flip(orders.remove('ord-1')),
    );
    const group = await run(({ groups }) => Effect.flip(groups.remove(GROUP)));

    for (const failure of [release, remove, group]) {
      expect(isStoreFault(failure)).toBe(true);
    }
  });
});

describe('a payment receipt', () => {
  it('leaves an entry already redacted as it is when it redacts the rest', async () => {
    const { run } = world({
      [ORDER_COLLECTION]: [
        {
          ...serializeEntity(ProductOrder, anOrder('ord-1')),
          id: 'ord-1',
          paymentEvidence: [
            { id: 'e-0', sha256: 'aa', redactedAt: new Date('2026-01-01') },
            { id: 'e-1', sha256: 'bb', objectKey: 'evidence/ord-1/e-1' },
          ],
        },
      ],
    });

    const { removed, order } = await run(stores =>
      Effect.gen(function* () {
        const removed = yield* stores.orders.redactEvidence(
          GROUP,
          new Date('2026-11-02'),
        );
        return { removed, order: yield* stores.orders.get('ord-1') };
      }),
    );

    expect(removed).toEqual(['evidence/ord-1/e-1']);
    expect(order?.paymentEvidence.map(entry => entry.objectKey)).toEqual([
      undefined,
      undefined,
    ]);
    expect(
      new Date(order?.paymentEvidence[0]?.redactedAt as Date).toISOString(),
    ).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('MongoOrderStoresLayer', () => {
  it('fails to build when its indexes cannot be ensured', async () => {
    const { fake, run } = world();
    fake.failOn('createIndex', new Error('not primary'));

    await expect(run(() => Effect.void)).rejects.toThrow();
  });
});

describe('a return', () => {
  /** Two lines handed over: two lamps and a shade. */
  const handedOver = async (run: ReturnType<typeof world>['run']) => {
    await run(({ groups }) => groups.open(aGroup(), undefined));
    await run(({ orders }) =>
      orders.place(
        Object.assign(anOrder('ord-1'), {
          items: [
            Object.assign(new OrderItem('o-1', 'Lámpara', 2, 10, 'GTQ'), {
              lineTotal: 20,
              saleUnit: 'UN',
            }),
            Object.assign(new OrderItem('o-2', 'Pantalla', 1, 5, 'GTQ'), {
              lineTotal: 5,
              saleUnit: 'UN',
            }),
          ],
        }),
        undefined,
      ),
    );
    for (const move of [
      'confirm',
      'mark-dispatched',
      'close-fulfilled',
    ] as const)
      await run(({ orders }) => orders.move('ord-1', move, undefined));
    return (await run(({ orders }) => orders.get('ord-1'))) as ProductOrder;
  };

  const aReturn = (order: ProductOrder, id: string) =>
    Object.assign(new ProductReturn(), {
      id,
      orderId: 'ord-1',
      vendorId: 'v-1',
      lines: [returnLineOf(order.items[0] as OrderItem, 0, 1)],
      amount: 10,
      currency: 'GTQ',
    });

  /**
   * Another return's write landing between this unit's read and its write:
   * the next conditional rewrite of the order's lines (up to `times` of them)
   * finds the revision moved.
   */
  const race = (fake: Fake, times = 1) => {
    const db = fake.db as Db;
    const collection = db.collection.bind(db);
    let left = times;
    (db as { collection: unknown }).collection = (name: string) => {
      const real = collection(name);
      if (name !== ORDER_COLLECTION) return real;
      return Object.assign(Object.create(real) as object, {
        findOneAndUpdate: async (
          filter: Record<string, unknown>,
          ...rest: unknown[]
        ) => {
          if ('returnRevision' in filter && left > 0) {
            left -= 1;
            await real.updateOne(
              { id: filter['id'] },
              { $inc: { returnRevision: 1 } },
            );
          }
          return (real.findOneAndUpdate as (...args: unknown[]) => unknown)(
            filter,
            ...rest,
          );
        },
      });
    };
  };

  const itemsOf = (fake: Fake) =>
    fake.read(ORDER_COLLECTION).find(doc => doc['id'] === 'ord-1')?.[
      'items'
    ] as Record<string, number>[];

  it('holds only the lines it returns, and refuses a claim another return raced', async () => {
    const { fake, run } = world();
    const order = await handedOver(run);
    await run(({ orders }) =>
      orders.claimReturn(aReturn(order, 'r-1'), undefined),
    );
    race(fake);

    const raced = await run(({ orders }) =>
      orders.claimReturn(
        Object.assign(aReturn(order, 'r-2'), {
          lines: [returnLineOf(order.items[1] as OrderItem, 1, 1)],
        }),
        undefined,
      ),
    );

    expect(raced).toEqual({ _tag: 'stale' });
    expect(itemsOf(fake).map(item => item['returningQuantity'])).toEqual([
      1, 0,
    ]);
  });

  it('lands a release and a settle that another return raced, on the next read', async () => {
    const { fake, run } = world();
    const order = await handedOver(run);
    await run(({ orders }) =>
      orders.claimReturn(aReturn(order, 'r-1'), undefined),
    );
    const now = (await run(({ orders }) =>
      orders.get('ord-1'),
    )) as ProductOrder;
    await run(({ orders }) =>
      orders.claimReturn(
        Object.assign(aReturn(now, 'r-2'), {
          lines: [returnLineOf(now.items[1] as OrderItem, 1, 1)],
        }),
        undefined,
      ),
    );
    race(fake);
    const released = await run(({ orders }) => orders.releaseReturn('r-2'));
    race(fake);
    const settled = await run(({ orders }) =>
      orders.settleReturn('r-1', undefined),
    );

    expect(released).toBe(true);
    expect(settled).toMatchObject({ id: 'r-1', status: 'settled' });
    expect(itemsOf(fake)).toMatchObject([
      { returnedQuantity: 1, returningQuantity: 0 },
      { returnedQuantity: 0, returningQuantity: 0 },
    ]);
    expect(
      eventsOf(fake).filter(event => event.name === 'order.returned'),
    ).toHaveLength(1);
  });

  it('gives a settle up after five races in a row, leaving the return pending', async () => {
    const { fake, run } = world();
    const order = await handedOver(run);
    await run(({ orders }) =>
      orders.claimReturn(aReturn(order, 'r-1'), undefined),
    );
    race(fake, 5);

    expect(
      await run(({ orders }) => orders.settleReturn('r-1', undefined)),
    ).toBeUndefined();
    expect(
      fake.read(RETURN_COLLECTION).find(doc => doc['id'] === 'r-1')?.['status'],
    ).toBe('pending');
  });

  it('releases nothing when the order it held lines on is gone', async () => {
    const { run } = world();
    const order = await handedOver(run);
    await run(({ orders }) =>
      orders.claimReturn(aReturn(order, 'r-1'), undefined),
    );
    await run(({ orders }) => orders.remove('ord-1'));

    expect(await run(({ orders }) => orders.releaseReturn('r-1'))).toBe(false);
  });

  it('reports a claim whose return the driver failed to write, or wrote as taken, as a store failure', async () => {
    const taken = world();
    const order = await handedOver(taken.run);
    taken.fake.failOnce(
      'insertOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );
    const lost = world();
    await handedOver(lost.run);
    lost.fake.failOnce('findOneAndUpdate', new Error('network down'));
    const down = world();
    await handedOver(down.run);
    down.fake.failOnce('insertOne', new Error('network down'));

    for (const { run } of [taken, lost, down])
      expect(
        isStoreFault(
          await run(({ orders }) =>
            Effect.flip(orders.claimReturn(aReturn(order, 'r-1'), undefined)),
          ),
        ),
      ).toBe(true);
  });
});
