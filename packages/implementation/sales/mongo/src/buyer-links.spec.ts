import { TenantDatabaseResolverTag } from '@entifix/business';
import { MongoClientTag } from '@entifix/mongo';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  type BuyerLinks,
  BuyerLinksTag,
} from '@r10c/business-ts-sales-management';
import { describeBuyerLinksContract } from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  BUYER_LINK_COLLECTION,
  BUYER_LINK_INDEX_COLLECTION,
  MongoBuyerLinksLayer,
  SALES_BUYER_LINK_DB,
} from './buyer-links.js';

type Fake = ReturnType<typeof makeFakeMongoDb>;

/** One fake per tenant database and one for the control-plane index. */
const world = async (failing?: (name: string) => boolean) => {
  const fakes = new Map<string, Fake>();
  const dbOf = (name: string) => {
    let fake = fakes.get(name);
    if (fake === undefined) {
      fake = makeFakeMongoDb();
      fakes.set(name, fake);
    }
    const db = Object.assign(fake.db as object, { databaseName: name }) as Db;
    if (failing?.(name) !== true) return db;
    return {
      databaseName: name,
      collection: () => {
        throw new Error('down');
      },
    } as unknown as Db;
  };
  const layer = MongoBuyerLinksLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MongoClientTag, { db: dbOf } as never),
        Layer.succeed(TenantDatabaseResolverTag, {
          forOrganization: (organizationId: string) =>
            Effect.succeed(dbOf(`sales_${organizationId}`)),
        }),
      ),
    ),
  );
  const links = (await Effect.runPromise(
    Effect.provide(BuyerLinksTag, layer),
  )) as BuyerLinks;
  return { links, dbOf };
};

describeBuyerLinksContract('the Mongo cell', async () => (await world()).links);

const NOW = new Date('2026-12-03T12:00:00Z');
const LATER = new Date('2026-12-04T12:00:00Z');

describe('MongoBuyerLinksLayer', () => {
  it('keeps the link on the vendor’s side and the index in the control plane', async () => {
    const { links, dbOf } = await world();
    await Effect.runPromise(links.invite('org-a', 'c-1', 'd-1', LATER));
    await Effect.runPromise(links.redeem('org-a', 'd-1', 'p-1', NOW));

    expect(
      await dbOf('sales_org-a')
        .collection(BUYER_LINK_COLLECTION)
        .findOne({ customerId: 'c-1' }, { projection: { _id: 0 } }),
    ).toMatchObject({ partyId: 'p-1', redeemedDigest: 'd-1' });
    expect(
      await dbOf(SALES_BUYER_LINK_DB)
        .collection(BUYER_LINK_INDEX_COLLECTION)
        .findOne({ partyId: 'p-1' }, { projection: { _id: 0 } }),
    ).toEqual({ partyId: 'p-1', organizationId: 'org-a', customerId: 'c-1' });
  });

  it('refuses a buyer the unique index already links, racing the read', async () => {
    const { links, dbOf } = await world();
    await Effect.runPromise(links.invite('org-a', 'c-1', 'd-1', LATER));
    await Effect.runPromise(links.invite('org-a', 'c-2', 'd-2', LATER));
    await Effect.runPromise(links.redeem('org-a', 'd-1', 'p-1', NOW));
    // The other customer already carries the buyer — as a concurrent
    // redemption would have written it between the read and the write.
    const tenant = dbOf('sales_org-a').collection(BUYER_LINK_COLLECTION);
    await tenant.updateOne({ customerId: 'c-1' }, { $unset: { partyId: '' } });
    await tenant.updateOne({ customerId: 'c-1' }, { $set: { partyId: 'p-2' } });

    const failure = await Effect.runPromise(
      Effect.flip(links.redeem('org-a', 'd-2', 'p-2', NOW)),
    );
    expect(failure._tag).toBe('BuyerAlreadyLinked');
  });

  it('refuses an invitation spent between the read and the write', async () => {
    const { links, dbOf } = await world();
    await Effect.runPromise(links.invite('org-a', 'c-1', 'd-1', LATER));
    const db = dbOf('sales_org-a');
    const collection = db.collection.bind(db);
    let reads = 0;
    Object.assign(db, {
      collection: (name: string) => {
        const found = collection(name);
        if (name !== BUYER_LINK_COLLECTION) return found;
        return Object.assign(Object.create(found) as object, {
          findOne: async (...args: Parameters<typeof found.findOne>) => {
            const record = await found.findOne(...args);
            reads += 1;
            if (reads === 1)
              await found.updateOne(
                { customerId: 'c-1' },
                { $unset: { inviteDigest: '' } },
              );
            return record;
          },
        });
      },
    });

    const failure = await Effect.runPromise(
      Effect.flip(links.redeem('org-a', 'd-1', 'p-1', NOW)),
    );
    expect(failure._tag).toBe('BuyerInviteInvalid');
    // Nothing linked, so the index names nobody.
    expect(
      await dbOf(SALES_BUYER_LINK_DB)
        .collection(BUYER_LINK_INDEX_COLLECTION)
        .findOne({ partyId: 'p-1' }),
    ).toBeNull();
  });

  it('puts the index back to the link that won when two invitations race for one buyer', async () => {
    const { links, dbOf } = await world();
    await Effect.runPromise(links.invite('org-a', 'c-1', 'd-1', LATER));
    await Effect.runPromise(links.invite('org-a', 'c-2', 'd-2', LATER));
    const db = dbOf('sales_org-a');
    const collection = db.collection.bind(db);
    let raced = false;
    Object.assign(db, {
      collection: (name: string) => {
        const found = collection(name);
        if (name !== BUYER_LINK_COLLECTION) return found;
        return Object.assign(Object.create(found) as object, {
          findOne: async (...args: Parameters<typeof found.findOne>) => {
            const record = await found.findOne(...args);
            // The other tab's redemption lands between this one's read of the
            // buyer's link and its write: the record and the index both name
            // the customer it linked.
            if (!raced && 'partyId' in (args[0] as object)) {
              raced = true;
              Object.assign(db, { collection });
              await Effect.runPromise(links.redeem('org-a', 'd-1', 'p-1', NOW));
            }
            return record;
          },
        });
      },
    });

    const failure = await Effect.runPromise(
      Effect.flip(links.redeem('org-a', 'd-2', 'p-1', NOW)),
    );
    expect(failure._tag).toBe('BuyerAlreadyLinked');
    expect(
      await dbOf(SALES_BUYER_LINK_DB)
        .collection(BUYER_LINK_INDEX_COLLECTION)
        .findOne({ partyId: 'p-1' }, { projection: { _id: 0 } }),
    ).toEqual({ partyId: 'p-1', organizationId: 'org-a', customerId: 'c-1' });
    expect(await Effect.runPromise(links.vendorsOf('p-1'))).toEqual([
      { organizationId: 'org-a', customerId: 'c-1' },
    ]);
  });

  it('answers Unavailable when the link write fails for any other reason', async () => {
    const { links, dbOf } = await world();
    await Effect.runPromise(links.invite('org-a', 'c-1', 'd-1', LATER));
    const db = dbOf('sales_org-a');
    const collection = db.collection.bind(db);
    Object.assign(db, {
      collection: (name: string) => {
        const found = collection(name);
        if (name !== BUYER_LINK_COLLECTION) return found;
        return Object.assign(Object.create(found) as object, {
          updateOne: () => Promise.reject(new Error('down')),
        });
      },
    });

    const failure = await Effect.runPromise(
      Effect.flip(links.redeem('org-a', 'd-1', 'p-1', NOW)),
    );
    expect(failure._tag).toBe('Unavailable');
  });

  it('answers Unavailable when the store is down', async () => {
    const { links } = await world(name => name === 'sales_org-down');
    const failure = await Effect.runPromise(
      Effect.flip(links.customerOfParty('org-down', 'p-1')),
    );
    expect(failure._tag).toBe('Unavailable');
  });
});
