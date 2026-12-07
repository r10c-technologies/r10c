import {
  TenantDatabaseResolverTag,
  TenantDirectoryTag,
} from '@entifix/business';
import { isStoreFault } from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import { COMMAND_INBOX_COLLECTION } from '@entifix/mongo/transactions';
import { makeRecordingEventBus } from '@entifix/testing-unit';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import {
  Reservation,
  type StockLedger,
  StockLedgerTag,
  StockMovement,
} from '@r10c/business-ts-stock-management';
import {
  CONTRACT_ORGANIZATIONS,
  describeStockLedgerContract,
} from '@r10c/business-ts-stock-management/testing';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  MongoStockLedgerLayer,
  MOVEMENT_COLLECTION,
  RESERVATION_COLLECTION,
  STOCK_ITEM_COLLECTION,
} from './stock-ledger.js';

type Fake = ReturnType<typeof makeFakeMongoDb>;

const named = (fake: Fake, name: string) =>
  Object.assign(fake.db as object, { databaseName: name }) as Db;

/** One organization's store, or several; the first fake is also the client. */
const world = (stores: Record<string, Fake> = { org: makeFakeMongoDb() }) => {
  const [client] = Object.values(stores) as [Fake];
  const dbs = Object.fromEntries(
    Object.entries(stores).map(([org, fake]) => [
      org,
      named(fake, `stock_${org}`),
    ]),
  );
  const bus = makeRecordingEventBus();
  const layer = MongoStockLedgerLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(EventBusTag, bus),
        Layer.succeed(OutboxMaxAttempts, 3),
        Layer.succeed(EventSourceTag, 'stock'),
        Layer.succeed(MongoClientTag, client as never),
        Layer.succeed(TenantDatabaseResolverTag, {
          forOrganization: (organizationId: string) =>
            Effect.succeed(dbs[organizationId] as Db),
        }),
        Layer.succeed(TenantDirectoryTag, {
          list: () =>
            Effect.succeed(
              Object.entries(dbs).map(([organizationId, handle]) => ({
                organizationId,
                handle,
              })),
            ),
        }),
      ),
    ),
  );
  const run = <A, E>(use: (ledger: StockLedger) => Effect.Effect<A, E>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        return yield* use(yield* StockLedgerTag);
      }).pipe(Effect.provide(layer)),
    );
  return { run, stores, bus };
};

describeStockLedgerContract('the Mongo ledger', () => {
  const stores = Object.fromEntries(
    CONTRACT_ORGANIZATIONS.map(org => [org, makeFakeMongoDb()]),
  );
  return world(stores).run(ledger => Effect.succeed(ledger));
});

const item = (offeringId: string, onHand: number, reserved = 0) => ({
  id: `item-${offeringId}`,
  offeringId,
  // Fixed by its first movement, as every stored item's is (ADR 0082 §4).
  unit: 'UN',
  onHand,
  reserved,
  available: onHand - reserved,
});

const aHold = (id: string, quantity: number) =>
  Object.assign(new Reservation(), {
    id,
    offeringId: 'o-1',
    unit: 'UN' as const,
    quantity,
    status: 'held',
    expiresAt: new Date(Date.now() + 60_000),
  });

const aMovement = (id: string, quantity: number, reason = 'receipt') =>
  Object.assign(new StockMovement('o-1', quantity, reason as never), {
    id,
    unit: 'UN' as const,
  });

const counterOf = (fake: Fake, offeringId = 'o-1') =>
  fake
    .read(STOCK_ITEM_COLLECTION)
    .find(doc => doc['offeringId'] === offeringId);

describe('taking a hold', () => {
  it('holds what is free, refuses what is not, and answers a redelivery with its first hold', async () => {
    const fake = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5, 2)],
    });
    const { run } = world({ org: fake });

    const held = await run(ledger =>
      ledger.take('org', aHold('r-1', 3), 'c-1'),
    );
    const refused = await run(ledger =>
      Effect.flip(ledger.take('org', aHold('r-2', 1), undefined)),
    );
    const again = await run(ledger =>
      ledger.take('org', aHold('r-3', 1), 'c-1'),
    );

    expect(held._tag).toBe('held');
    expect(refused).toMatchObject({
      _tag: 'InsufficientStock',
      requested: 1,
      available: 0,
    });
    expect(again).toMatchObject({
      _tag: 'replayed',
      reservation: { id: 'r-1' },
    });
    expect(counterOf(fake)?.['reserved']).toBe(5);
  });

  it('refuses a duplicate that remembers no hold, and a remembered hold that will not read back', async () => {
    const fake = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5)],
      [COMMAND_INBOX_COLLECTION]: [
        { commandId: 'c-empty', claimedAt: 'then' },
        {
          commandId: 'c-bad',
          claimedAt: 'then',
          replay: { record: 'not a record' },
        },
      ],
    });
    const { run } = world({ org: fake });

    const errors = await Promise.all([
      run(ledger =>
        Effect.flip(ledger.take('org', aHold('r-4', 1), 'c-empty')),
      ),
      run(ledger => Effect.flip(ledger.take('org', aHold('r-5', 1), 'c-bad'))),
    ]);

    expect(errors.every(isStoreFault)).toBe(true);
  });

  it('reports a take or a hold record the driver failed as store failures', async () => {
    const takeFails = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5)],
    });
    takeFails.failOn('updateOne', new Error('network down'));
    const recordFails = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5)],
    });
    recordFails.failOn('insertOne', new Error('disk full'));

    const errors = await Promise.all([
      world({ org: takeFails }).run(ledger =>
        Effect.flip(ledger.take('org', aHold('r-6', 1), undefined)),
      ),
      world({ org: recordFails }).run(ledger =>
        Effect.flip(ledger.take('org', aHold('r-7', 1), undefined)),
      ),
    ]);

    expect(errors.every(isStoreFault)).toBe(true);
  });
});

describe('ending a hold', () => {
  const seeded = () =>
    makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 10, 3)],
      [RESERVATION_COLLECTION]: [
        {
          id: 'r-1',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 3,
          status: 'held',
          reference: 'g-1:o-1',
        },
      ],
    });

  it('moves what is available in the same update as every counter (#555)', async () => {
    const fake = makeFakeMongoDb();
    const { run } = world({ org: fake });
    const receipt = aMovement('m-1', 10);

    await run(ledger => ledger.record('org', receipt));
    await run(ledger => ledger.take('org', aHold('h-1', 4), undefined));
    await run(ledger => ledger.take('org', aHold('h-2', 2), undefined));
    await run(ledger => ledger.end('org', 'h-1', 'converted'));
    await run(ledger => ledger.end('org', 'h-2', 'released'));

    const counter = counterOf(fake) as Record<string, number>;
    expect(counter).toMatchObject({ onHand: 6, reserved: 0, available: 6 });
  });

  it('releases a hold back to what is free', async () => {
    const fake = seeded();
    const { run } = world({ org: fake });

    const released = await run(ledger => ledger.end('org', 'r-1', 'released'));
    const again = await run(ledger => ledger.end('org', 'r-1', 'released'));

    expect([released, again]).toEqual(['transitioned', 'not-held']);
    expect(counterOf(fake)).toMatchObject({
      onHand: 10,
      reserved: 0,
      available: 10,
    });
  });

  it('converts a hold into a sale, which leaves the shelf and the ledger says so', async () => {
    const fake = seeded();
    const { run } = world({ org: fake });

    await run(ledger => ledger.end('org', 'r-1', 'converted'));

    expect(counterOf(fake)).toMatchObject({
      onHand: 7,
      reserved: 0,
      available: 7,
    });
    expect(fake.read(MOVEMENT_COLLECTION)[0]).toMatchObject({
      quantity: -3,
      reason: 'sale',
      causeType: 'reservation',
      causeId: 'r-1',
    });
  });

  it('ends nothing when another writer ended the hold between the read and the write', async () => {
    const fake = seeded();
    const { run } = world({ org: fake });
    // The read sees it held; the conditional write finds it gone.
    const real = (
      fake.db as { collection: (name: string) => Record<string, unknown> }
    ).collection;
    (fake.db as { collection: unknown }).collection = (name: string) => {
      const collection = real(name);
      return name !== RESERVATION_COLLECTION
        ? collection
        : {
            ...collection,
            updateOne: () =>
              Promise.resolve({ matchedCount: 0, modifiedCount: 0 }),
          };
    };

    expect(await run(ledger => ledger.end('org', 'r-1', 'converted'))).toBe(
      'not-held',
    );
  });

  it('resizes nothing when another writer moved the hold between the read and the write', async () => {
    const fake = seeded();
    const { run } = world({ org: fake });
    const real = (
      fake.db as { collection: (name: string) => Record<string, unknown> }
    ).collection;
    (fake.db as { collection: unknown }).collection = (name: string) => {
      const collection = real(name);
      return name !== RESERVATION_COLLECTION
        ? collection
        : {
            ...collection,
            updateOne: () =>
              Promise.resolve({ matchedCount: 0, modifiedCount: 0 }),
          };
    };

    expect(await run(ledger => ledger.resize('org', 'g-1:o-1', 3, 4))).toBe(
      'not-held',
    );
    expect(counterOf(fake)).toMatchObject({ reserved: 3, available: 7 });
  });

  it('reports a hold the driver could not read as a store failure', async () => {
    const fake = seeded();
    fake.failOn('findOne', new Error('network down'));

    const error = await world({ org: fake }).run(ledger =>
      Effect.flip(ledger.end('org', 'r-1', 'released')),
    );

    expect(isStoreFault(error)).toBe(true);
  });

  it('reports each step of an end the driver failed as a store failure', async () => {
    // The hold's own write, the sale it appends, and the one counter change.
    const steps = ['updateOne', 'insertOne', 'findOneAndUpdate'];
    for (const op of steps) {
      const fake = seeded();
      fake.failOn(op, new Error(`${op} failed`));

      const error = await world({ org: fake }).run(ledger =>
        Effect.flip(ledger.end('org', 'r-1', 'converted')),
      );

      expect(isStoreFault(error)).toBe(true);
    }
  });
});

describe('recording and restoring', () => {
  it('appends a movement and moves the counter, creating the item on its first movement', async () => {
    const fake = makeFakeMongoDb();
    const { run } = world({ org: fake });

    await run(ledger => ledger.record('org', aMovement('m-1', 5)));
    await run(ledger => ledger.record('org', aMovement('m-2', 2)));

    expect(counterOf(fake)).toMatchObject({ onHand: 7, reserved: 0 });
    expect(fake.read(MOVEMENT_COLLECTION)).toHaveLength(2);
  });

  it('retries a first counter a sibling created under it, and gives up if that keeps happening', async () => {
    const once = makeFakeMongoDb();
    once.failOnce(
      'updateOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );
    const always = makeFakeMongoDb();
    always.failOn(
      'updateOne',
      Object.assign(new Error('E11000'), { code: 11000 }),
    );

    await world({ org: once }).run(ledger =>
      ledger.record('org', aMovement('m-3', 1)),
    );
    const error = await world({ org: always }).run(ledger =>
      Effect.flip(ledger.record('org', aMovement('m-4', 1))),
    );

    expect(counterOf(once)?.['onHand']).toBe(1);
    expect(isStoreFault(error)).toBe(true);
  });

  it('reports a counter or a movement the driver failed as a store failure', async () => {
    const counterFails = makeFakeMongoDb();
    counterFails.failOn('updateOne', new Error('network down'));
    const appendFails = makeFakeMongoDb();
    appendFails.failOn('insertOne', new Error('disk full'));

    const errors = await Promise.all([
      world({ org: counterFails }).run(ledger =>
        Effect.flip(ledger.record('org', aMovement('m-5', 1))),
      ),
      world({ org: appendFails }).run(ledger =>
        Effect.flip(ledger.record('org', aMovement('m-6', 1))),
      ),
    ]);

    expect(errors.every(isStoreFault)).toBe(true);
  });

  it('restores once, and answers a redelivered command with its first restoration', async () => {
    const fake = makeFakeMongoDb({ [STOCK_ITEM_COLLECTION]: [item('o-1', 0)] });
    const { run } = world({ org: fake });

    const restored = await run(ledger =>
      ledger.restore('org', aMovement('m-7', 2, 'cancellation'), 'k-1'),
    );
    const again = await run(ledger =>
      ledger.restore('org', aMovement('m-8', 2, 'cancellation'), 'k-1'),
    );

    expect(restored._tag).toBe('restored');
    expect(again).toMatchObject({ _tag: 'replayed', movement: { id: 'm-7' } });
    expect(counterOf(fake)?.['onHand']).toBe(2);
  });
});

describe('reconciling counters with the ledger', () => {
  it('reports each organization’s drifted item, and corrects nothing', async () => {
    const drifted = makeFakeMongoDb({
      // Ten received, one sold: nine on hand, one held — but the counter says 8.
      [STOCK_ITEM_COLLECTION]: [item('o-1', 8, 1), item('o-2', 3)],
      [MOVEMENT_COLLECTION]: [
        { id: 'm-1', offeringId: 'o-1', unit: 'UN', quantity: 10 },
        { id: 'm-2', offeringId: 'o-1', unit: 'UN', quantity: -1 },
        { id: 'm-3', offeringId: 'o-2', unit: 'UN', quantity: 3 },
      ],
      [RESERVATION_COLLECTION]: [
        {
          id: 'r-1',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 1,
          status: 'held',
        },
        {
          id: 'r-2',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 4,
          status: 'released',
        },
      ],
    });
    const clean = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 2)],
      [MOVEMENT_COLLECTION]: [
        { id: 'm-1', offeringId: 'o-1', unit: 'UN', quantity: 2 },
      ],
    });
    const { run } = world({ a: drifted, b: clean });

    const found = await run(ledger => ledger.reconcile());

    expect(found).toEqual({
      drifts: [
        {
          organizationId: 'a',
          offeringId: 'o-1',
          expected: { onHand: 9, reserved: 1 },
          actual: expect.objectContaining({ onHand: 8, reserved: 1 }),
        },
      ],
    });
    expect(drifted.read(STOCK_ITEM_COLLECTION)[0]).toMatchObject({ onHand: 8 });
  });

  it('fails as the store when a read fails', async () => {
    const failing = makeFakeMongoDb();
    failing.failOn('find', new Error('network down'));
    const { run } = world({ a: failing });

    const failure = await run(ledger => Effect.flip(ledger.reconcile()));

    expect(isStoreFault(failure)).toBe(true);
  });
});

describe('releasing expired holds', () => {
  const past = new Date(Date.now() - 60_000);
  const future = new Date(Date.now() + 60_000);

  it('releases every expired hold in every organization, and leaves a fresh one', async () => {
    const one = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5, 2)],
      [RESERVATION_COLLECTION]: [
        {
          id: 'r-old',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 1,
          status: 'held',
          expiresAt: past,
        },
        {
          id: 'r-new',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 1,
          status: 'held',
          expiresAt: future,
        },
      ],
    });
    const two = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5, 1)],
      [RESERVATION_COLLECTION]: [
        {
          id: 'r-old-2',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 1,
          status: 'held',
          expiresAt: past,
        },
      ],
    });

    const released = await world({ one, two }).run(ledger =>
      ledger.releaseExpired(),
    );

    expect(released).toEqual({ released: 2, failed: [] });
    expect(counterOf(one)?.['reserved']).toBe(1);
    expect(counterOf(two)?.['reserved']).toBe(0);
  });

  it('reports a hold it could not release and goes on, and fails on a listing it could not read', async () => {
    const fake = makeFakeMongoDb({
      [STOCK_ITEM_COLLECTION]: [item('o-1', 5, 1)],
      [RESERVATION_COLLECTION]: [
        {
          id: 'r-old',
          offeringId: 'o-1',
          unit: 'UN',
          quantity: 1,
          status: 'held',
          expiresAt: past,
        },
      ],
    });
    fake.failOn('findOne', new Error('network down'));
    const unreadable = makeFakeMongoDb();
    unreadable.failOn('find', new Error('network down'));

    const sweep = await world({ org: fake }).run(ledger =>
      ledger.releaseExpired(),
    );

    expect(sweep.released).toBe(0);
    expect(sweep.failed).toHaveLength(1);
    expect(sweep.failed[0]).toMatchObject({ reservationId: 'r-old' });
    expect(sweep.failed[0]?.failure).toSatisfy(isStoreFault);
    expect(
      await world({ org: unreadable }).run(ledger =>
        Effect.flip(ledger.releaseExpired()),
      ),
    ).toSatisfy(isStoreFault);
  });
});

describe('MongoStockLedgerLayer', () => {
  it('ensures an organization’s counter index once, however many writes follow', async () => {
    const fake = makeFakeMongoDb();

    await world({ org: fake }).run(ledger =>
      Effect.andThen(ledger.record('org', aMovement('m-10', 1)), () =>
        ledger.record('org', aMovement('m-11', 1)),
      ),
    );

    expect(counterOf(fake)?.['onHand']).toBe(2);
  });

  it('reports a counter index it could not ensure as a store failure', async () => {
    const fake = makeFakeMongoDb();
    fake.failOn('createIndex', new Error('not primary'));

    const error = await world({ org: fake }).run(ledger =>
      Effect.flip(ledger.record('org', aMovement('m-9', 1))),
    );

    expect(isStoreFault(error)).toBe(true);
  });
});

describe('announcing a change', () => {
  const changes = (bus: ReturnType<typeof makeRecordingEventBus>) =>
    bus.published
      .filter(event => event.name === 'stock-item.changed')
      .map(event => ({
        version: event.version,
        audience: event.audience,
        data: event.data,
      }));

  it('announces every counter move once, at an increasing version, to its organization', async () => {
    const { run, bus } = world();
    const receipt = Object.assign(new StockMovement('off-1', 5, 'receipt'), {
      unit: 'UN' as const,
      id: 'mv-1',
    });
    await run(ledger => ledger.record('org', receipt));
    const hold = Object.assign(new Reservation('off-1', 2), {
      unit: 'UN' as const,
      id: 'res-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await run(ledger => ledger.take('org', hold, undefined));
    await run(ledger => ledger.end('org', 'res-1', 'converted'));

    expect(changes(bus)).toEqual([
      {
        version: 1,
        audience: [{ kind: 'organization', id: 'org' }],
        data: expect.objectContaining({ onHand: 5, reserved: 0, available: 5 }),
      },
      {
        version: 2,
        audience: [{ kind: 'organization', id: 'org' }],
        data: expect.objectContaining({ onHand: 5, reserved: 2, available: 3 }),
      },
      {
        version: 3,
        audience: [{ kind: 'organization', id: 'org' }],
        data: expect.objectContaining({ onHand: 3, reserved: 0, available: 3 }),
      },
    ]);
  });

  it('announces nothing for a hold refused or one already ended', async () => {
    const { run, bus } = world();
    const short = Object.assign(new Reservation('off-9', 1), {
      unit: 'UN' as const,
      id: 'res-9',
      expiresAt: new Date(Date.now() + 60_000),
    });

    await run(ledger => Effect.flip(ledger.take('org', short, undefined)));
    await run(ledger => ledger.end('org', 'res-9', 'released'));

    expect(changes(bus)).toEqual([]);
  });

  // ADR 0078 §2: the ledger line itself, beside the counter a screen reads.
  it('announces each ledger line, with its cause, from the unit that wrote it', async () => {
    const { run, bus } = world();
    const receipt = Object.assign(new StockMovement('off-1', 5, 'receipt'), {
      unit: 'UN' as const,
      id: 'mv-1',
    });
    await run(ledger => ledger.record('org', receipt));
    const hold = Object.assign(new Reservation('off-1', 2), {
      unit: 'UN' as const,
      id: 'res-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await run(ledger => ledger.take('org', hold, undefined));
    await run(ledger => ledger.end('org', 'res-1', 'converted'));

    expect(
      bus.published
        .filter(event => event.name === 'stock-movement.recorded')
        .map(event => ({ audience: event.audience, data: event.data })),
    ).toEqual([
      {
        audience: undefined,
        data: expect.objectContaining({
          id: 'mv-1',
          organizationId: 'org',
          quantity: 5,
          reason: 'receipt',
          cause: { type: 'manual', id: 'mv-1' },
        }),
      },
      {
        audience: undefined,
        data: expect.objectContaining({
          organizationId: 'org',
          offeringId: 'off-1',
          quantity: -2,
          reason: 'sale',
          cause: { type: 'reservation', id: 'res-1' },
        }),
      },
    ]);
  });
});
