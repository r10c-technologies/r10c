import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  crossingOpening,
  describeCrossingStoreContract,
} from '@r10c/business-ts-authn/testing';
import { Effect } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  CROSSING_COLLECTION,
  ensureCrossingIndexes,
  makeMongoCrossingStore,
} from './crossing-store.js';
import {
  ENTITLEMENT_COLLECTION,
  ORGANIZATION_COLLECTION,
} from './organization-announcements.js';

let db: Db;

describeCrossingStoreContract(
  'the Mongo crossing store',
  async ({ shops }) => {
    db = makeFakeMongoDb().db as Db;
    for (const shop of shops) {
      await db
        .collection(ORGANIZATION_COLLECTION)
        .insertOne({ id: shop.id, status: shop.status });
      await db
        .collection(ENTITLEMENT_COLLECTION)
        .insertOne({ organizationId: shop.id, domains: shop.domains });
    }
    await Effect.runPromise(ensureCrossingIndexes(db));
    return makeMongoCrossingStore(db);
  },
  async organizationId => {
    await db
      .collection(ORGANIZATION_COLLECTION)
      .updateOne({ id: organizationId }, { $set: { status: 'suspended' } });
  },
);

describe('the Mongo crossing store', () => {
  it('keeps the session beside the record, never as one of its members', async () => {
    const fake = makeFakeMongoDb().db as Db;
    const store = makeMongoCrossingStore(fake);
    await Effect.runPromise(store.record(crossingOpening('c-1')));
    await Effect.runPromise(store.attach('c-1', 's-1'));

    expect(
      await fake.collection(CROSSING_COLLECTION).findOne({ id: 'c-1' }),
    ).toMatchObject({ status: 'open', sessionId: 's-1', mode: 'read' });
  });

  it('answers Unavailable when a record cannot be written', async () => {
    const failing = {
      collection: () => ({
        insertOne: () => Promise.reject(new Error('down')),
      }),
    } as unknown as Db;

    const failure = await Effect.runPromise(
      Effect.flip(
        makeMongoCrossingStore(failing).record(crossingOpening('c-1')),
      ),
    );

    expect(failure._tag).toBe('Unavailable');
  });

  it('answers Unavailable when the store fails', async () => {
    const failing = {
      collection: () => {
        throw new Error('down');
      },
    } as unknown as Db;
    const store = makeMongoCrossingStore(failing);

    const failure = await Effect.runPromise(
      Effect.flip(store.isLive('c-1', new Date())),
    );

    expect(failure._tag).toBe('Unavailable');
  });
});
