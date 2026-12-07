import { isStoreFault, NotFound } from '@entifix/core';
import { MongoClientTag, MongoDatabaseTag } from '@entifix/mongo';
import {
  ensureOutboxIndexes,
  OUTBOX_COLLECTION,
} from '@entifix/mongo/transactions';
import { makeRecordingEventBus } from '@entifix/testing-unit';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import { type EventBus, OutboxMaxAttempts } from '@entifix/transactions';
import { EventBusTag, EventSourceTag } from '@entifix/transactions';
import { ORGANIZATION_ANNOUNCED } from '@r10c/business-ts-party-contracts';
import {
  OrganizationFiscalIdentityTag,
  OrganizationPaymentLinkAcceptanceTag,
  OrganizationWhatsappNumberTag,
} from '@r10c/business-ts-party-management';
import { Effect, Exit } from 'effect';
import { Layer } from 'effect';
import type { Db, MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  announcementOf,
  commerceOf,
  ENTITLEMENT_COLLECTION,
  makeMongoOrganizationFiscalIdentity,
  makeMongoOrganizationPaymentLinkAcceptance,
  makeMongoOrganizationWhatsappNumber,
  MongoOrganizationFiscalIdentityLayer,
  MongoOrganizationPaymentLinkAcceptanceLayer,
  MongoOrganizationWhatsappNumberLayer,
  ORGANIZATION_COLLECTION,
  rebuildOrganizationAnnouncements,
  seedOrganizations,
  writeOrganization,
} from './organization-announcements.js';

const FISCAL = {
  taxId: '10000003',
  legalName: 'Demo Vendor, S.A.',
  taxRegime: 'general' as const,
  establishmentCode: '1',
};
const SEED = {
  id: 'org-1',
  name: 'Demo Vendor',
  slug: 'demo-vendor',
  ...FISCAL,
};
const FIRST = new Date('2026-10-23T10:00:00.000Z');
const LATER = new Date('2026-10-24T10:00:00.000Z');

const storeWith = async (
  seed: Record<string, Record<string, unknown>[]> = {},
) => {
  const fake = makeFakeMongoDb(seed);
  const db = fake.db as Db;
  await Effect.runPromise(ensureOutboxIndexes(db));
  const client = { startSession: () => fake.startSession() } as MongoClient;
  return { fake, db, client, bus: makeRecordingEventBus() };
};

const write = (
  store: Awaited<ReturnType<typeof storeWith>>,
  row: Record<string, unknown>,
  now: Date,
) =>
  Effect.runPromise(
    writeOrganization(store.client, store.db, row, 'auth', now).pipe(
      Effect.provideService(EventBusTag, store.bus),
      Effect.provideService(OutboxMaxAttempts, 3),
    ),
  );

describe('announcementOf', () => {
  it('names the organization at the moment of its last write', () => {
    expect(announcementOf({ ...SEED, updatedAt: FIRST })).toEqual({
      organizationId: 'org-1',
      displayName: 'Demo Vendor',
      announcedAt: FIRST.toISOString(),
      acceptsCod: false,
      holdsStock: false,
      acceptsLink: false,
      whatsappNumber: '',
      sampleStore: false,
      suspended: false,
      fiscal: FISCAL,
    });
  });

  it('says the seller is a sample store when its organization was seeded as one', () => {
    expect(
      announcementOf({ ...SEED, sampleStore: true, updatedAt: FIRST }),
    ).toMatchObject({ sampleStore: true });
  });

  it('carries the WhatsApp number its organization stated', () => {
    expect(
      announcementOf({
        ...SEED,
        whatsappNumber: '+50255551234',
        updatedAt: FIRST,
      }),
    ).toMatchObject({ whatsappNumber: '+50255551234' });
  });

  it('says the seller takes payment links when its organization says so', () => {
    expect(
      announcementOf({ ...SEED, acceptsPaymentLink: true, updatedAt: FIRST }),
    ).toMatchObject({ acceptsLink: true });
  });

  it('announces nothing for an organization with no fiscal identity', () => {
    expect(
      announcementOf({ ...SEED, legalName: ' ', updatedAt: FIRST }),
    ).toBeUndefined();
  });

  it('says the seller ships cash on delivery when it is provisioned to ship', () => {
    expect(
      announcementOf(
        { ...SEED, updatedAt: FIRST },
        { acceptsCod: true, holdsStock: true },
      ),
    ).toMatchObject({ acceptsCod: true, holdsStock: true });
  });

  it.each([
    ['no id', { name: 'x', updatedAt: FIRST }],
    ['a blank name', { id: 'org-1', name: ' ', updatedAt: FIRST }],
    ['no stamp', { id: 'org-1', name: 'x' }],
    [
      'a stamp that is a string',
      { id: 'org-1', name: 'x', updatedAt: 'today' },
    ],
    ['an invalid date', { id: 'org-1', name: 'x', updatedAt: new Date('x') }],
  ])('has nothing to announce for a row with %s', (_label, row) => {
    expect(announcementOf(row)).toBeUndefined();
  });
});

describe('commerceOf', () => {
  it('reads cash on delivery off shipping and holding stock off stock, and nothing else', () => {
    expect(commerceOf({ domains: ['shipping-order-management'] })).toEqual({
      acceptsCod: true,
      holdsStock: false,
    });
    expect(commerceOf({ domains: ['stock-management'] })).toEqual({
      acceptsCod: false,
      holdsStock: true,
    });
    expect(commerceOf({ domains: 'shipping-order-management' })).toEqual({
      acceptsCod: false,
      holdsStock: false,
    });
    expect(commerceOf(null)).toEqual({ acceptsCod: false, holdsStock: false });
  });
});

describe('writeOrganization', () => {
  it('announces a seller provisioned to ship as accepting cash on delivery', async () => {
    const store = await storeWith({
      [ENTITLEMENT_COLLECTION]: [
        { organizationId: 'org-1', domains: ['shipping-order-management'] },
      ],
    });

    await write(store, SEED, FIRST);

    const [entry] = store.fake.read(OUTBOX_COLLECTION);
    expect(entry?.['event']).toMatchObject({ data: { acceptsCod: true } });
  });

  it('writes a new organization and its announcement together', async () => {
    const store = await storeWith();

    expect(await write(store, SEED, FIRST)).toBe('written');

    expect(store.fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({ ...SEED, updatedAt: FIRST }),
    ]);
    const [entry] = store.fake.read(OUTBOX_COLLECTION);
    expect(entry?.['event']).toMatchObject({
      name: ORGANIZATION_ANNOUNCED,
      id: `org-1:${FIRST.toISOString()}`,
      source: 'auth',
      data: {
        organizationId: 'org-1',
        displayName: 'Demo Vendor',
        announcedAt: FIRST.toISOString(),
        acceptsCod: false,
        holdsStock: false,
      },
    });
  });

  it('announces at commit rather than at the relay’s next sweep', async () => {
    const store = await storeWith();

    await write(store, SEED, FIRST);

    expect(store.bus.published.map(event => event.id)).toEqual([
      `org-1:${FIRST.toISOString()}`,
    ]);
  });

  it('leaves an unchanged organization alone, stamp and outbox included', async () => {
    // The seed runs on every boot. Re-stamping it would announce a rename
    // nobody made on every restart.
    const store = await storeWith();
    await write(store, SEED, FIRST);

    expect(await write(store, SEED, LATER)).toBe('unchanged');

    expect(store.fake.read(ORGANIZATION_COLLECTION)[0]?.['updatedAt']).toEqual(
      FIRST,
    );
    expect(store.fake.read(OUTBOX_COLLECTION)).toHaveLength(1);
  });

  it('announces a rename as a message of its own, at the new moment', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);

    expect(await write(store, { ...SEED, name: 'Renamed' }, LATER)).toBe(
      'written',
    );

    const announced = store.fake
      .read(OUTBOX_COLLECTION)
      .map(entry => (entry['event'] as { id: string }).id);
    expect(announced).toEqual([
      `org-1:${FIRST.toISOString()}`,
      `org-1:${LATER.toISOString()}`,
    ]);
  });

  it('stamps a row written before stamps existed, so it can be announced', async () => {
    const store = await storeWith({ [ORGANIZATION_COLLECTION]: [{ ...SEED }] });

    expect(await write(store, SEED, FIRST)).toBe('written');
    expect(store.fake.read(OUTBOX_COLLECTION)).toHaveLength(1);
  });

  it('writes but announces nothing for a row with no name', async () => {
    const store = await storeWith();

    await write(store, { id: 'org-2', slug: 'nameless' }, FIRST);

    expect(store.fake.read(ORGANIZATION_COLLECTION)).toHaveLength(1);
    expect(store.fake.read(OUTBOX_COLLECTION)).toHaveLength(0);
  });

  it('fails as a store fault when the read or the write does', async () => {
    const unreadable = await storeWith();
    unreadable.fake.failOn('findOne', new Error('down'));
    const unwritable = await storeWith();
    unwritable.fake.failOn('updateOne', new Error('down'));

    await expect(write(unreadable, SEED, FIRST)).rejects.toSatisfy(
      isStoreFault,
    );
    await expect(write(unwritable, SEED, FIRST)).rejects.toSatisfy(
      isStoreFault,
    );
  });

  it('answers a duplicate on any key but the slug as the store failing', async () => {
    const store = await storeWith();
    store.fake.failOn(
      'updateOne',
      Object.assign(new Error('E11000'), {
        code: 11000,
        keyPattern: { id: 1 },
      }),
    );

    await expect(write(store, SEED, FIRST)).rejects.toSatisfy(isStoreFault);
  });
});

describe('rebuildOrganizationAnnouncements', () => {
  const published: string[] = [];
  const bus = {
    publish: (event: { id: string }) =>
      Effect.sync(() => {
        published.push(event.id);
      }),
  } as unknown as EventBus;
  const rebuild = (db: Db) => {
    published.length = 0;
    return Effect.runPromise(rebuildOrganizationAnnouncements(db, bus, 'auth'));
  };

  it('re-announces at the stored stamp, never at now', async () => {
    const store = await storeWith({
      [ORGANIZATION_COLLECTION]: [{ ...SEED, updatedAt: FIRST }],
      // A provisioning change moves no stamp: the walk is what carries it.
      [ENTITLEMENT_COLLECTION]: [
        { organizationId: 'org-1', domains: ['shipping-order-management'] },
      ],
    });

    const report = await rebuild(store.db);

    expect(report.announced).toBe(1);
    // Left to the relay: a first announcement goes through the outbox.
    expect(published).toEqual([]);
    const [entry] = store.fake.read(OUTBOX_COLLECTION);
    expect((entry?.['event'] as { id: string }).id).toBe(
      `org-1:${FIRST.toISOString()}`,
    );
    expect(entry?.['event']).toMatchObject({ data: { acceptsCod: true } });
  });

  it('re-states what was already sent on the bus, and adds nothing to the outbox', async () => {
    // "Sent" is not "received": a fresh lab can send before the consumer's
    // queue exists, and the broker drops it. The re-statement is what repairs
    // that, with the same id and the same stamp.
    const store = await storeWith();
    await write(store, SEED, FIRST);

    const report = await rebuild(store.db);

    expect(report).toEqual({
      announced: 0,
      revived: 0,
      restated: 1,
      unannounceable: 0,
    });
    expect(published).toEqual([`org-1:${FIRST.toISOString()}`]);
    expect(store.fake.read(OUTBOX_COLLECTION)).toHaveLength(1);
  });

  it('puts a quarantined announcement back in the queue', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const [entry] = store.fake.read(OUTBOX_COLLECTION);
    store.fake.seed(OUTBOX_COLLECTION, [
      { ...entry, quarantined: true, attempts: 5 },
    ]);

    const report = await rebuild(store.db);

    expect(report.revived).toBe(1);
    expect(store.fake.read(OUTBOX_COLLECTION)[0]?.['quarantined']).toBe(false);
  });

  it('counts a row it cannot announce rather than failing the walk', async () => {
    const store = await storeWith({
      [ORGANIZATION_COLLECTION]: [
        { ...SEED },
        { id: 'org-2', name: 'Two', updatedAt: FIRST, ...FISCAL },
      ],
    });

    const report = await rebuild(store.db);

    expect(report.unannounceable).toBe(1);
    expect(report.announced).toBe(1);
  });

  it('fails as a store fault when the store cannot be read', async () => {
    const store = await storeWith();
    store.fake.failOn('find', new Error('down'));

    await expect(rebuild(store.db)).rejects.toSatisfy(isStoreFault);
  });
});

describe('seeding and the boot walk', () => {
  const quietBus = { publish: () => Effect.void } as unknown as EventBus;
  const services = (store: Awaited<ReturnType<typeof storeWith>>) =>
    Layer.mergeAll(
      Layer.succeed(MongoClientTag, store.client),
      Layer.succeed(MongoDatabaseTag, store.db),
      Layer.succeed(EventBusTag, quietBus),
      Layer.succeed(OutboxMaxAttempts, 3),
      Layer.succeed(EventSourceTag, 'auth'),
    );

  it('seeds each organization through the announcing write', async () => {
    const store = await storeWith();

    await Effect.runPromise(
      seedOrganizations([{ row: SEED }]).pipe(Effect.provide(services(store))),
    );

    expect(store.fake.read(ORGANIZATION_COLLECTION)).toHaveLength(1);
    expect(store.fake.read(OUTBOX_COLLECTION)).toHaveLength(1);
  });
});

describe('the fiscal identity', () => {
  const {
    taxId: _t,
    legalName: _l,
    taxRegime: _r,
    establishmentCode: _e,
    ...BARE
  } = SEED;

  it('is seeded only onto a new organization', async () => {
    const store = await storeWith();
    const run = (seed: Record<string, unknown>, now: Date) =>
      Effect.runPromise(
        writeOrganization(store.client, store.db, BARE, 'auth', now, {
          initial: seed,
        }).pipe(
          Effect.provideService(EventBusTag, store.bus),
          Effect.provideService(OutboxMaxAttempts, 3),
        ),
      );
    expect(await run(FISCAL, FIRST)).toBe('written');
    expect(await run({ ...FISCAL, taxId: '20000006' }, LATER)).toBe(
      'unchanged',
    );
    expect(store.fake.read(ORGANIZATION_COLLECTION)).toEqual([
      expect.objectContaining({ taxId: '10000003' }),
    ]);
  });

  it('is set by the organization and re-announced with its name', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const writer = makeMongoOrganizationFiscalIdentity(
      store.client,
      store.db,
      'auth',
      store.bus,
      3,
    );
    await Effect.runPromise(
      writer.set('org-1', { ...FISCAL, taxRegime: 'small-taxpayer' }),
    );
    expect(await Effect.runPromise(writer.get('org-1'))).toEqual({
      ...FISCAL,
      taxRegime: 'small-taxpayer',
    });
    const last = store.fake.read(OUTBOX_COLLECTION).at(-1);
    expect(last?.['event']).toMatchObject({
      data: {
        displayName: 'Demo Vendor',
        fiscal: { taxRegime: 'small-taxpayer' },
      },
    });
  });

  it('reads no identity from an organization that has none, or a bad one', async () => {
    const store = await storeWith({
      [ORGANIZATION_COLLECTION]: [
        { id: 'org-1', name: 'One' },
        { id: 'org-2', name: 'Two', ...FISCAL, taxRegime: 'feudal' },
      ],
    });
    const writer = makeMongoOrganizationFiscalIdentity(
      store.client,
      store.db,
      'auth',
      store.bus,
      3,
    );
    expect(await Effect.runPromise(writer.get('org-1'))).toBeUndefined();
    expect(await Effect.runPromise(writer.get('org-2'))).toBeUndefined();
  });

  it('answers NotFound for an organization nobody provisioned', async () => {
    const store = await storeWith();
    const writer = makeMongoOrganizationFiscalIdentity(
      store.client,
      store.db,
      'auth',
      store.bus,
      3,
    );
    const notFound = Exit.fail(new NotFound({ entity: 'organization' }));
    expect(await Effect.runPromiseExit(writer.set('org-9', FISCAL))).toEqual(
      notFound,
    );
    expect(await Effect.runPromiseExit(writer.get('org-9'))).toEqual(notFound);
  });
});

describe('MongoOrganizationFiscalIdentityLayer', () => {
  it('serves the port over the store it is given', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const fiscal = await Effect.runPromise(
      Effect.flatMap(OrganizationFiscalIdentityTag, port =>
        port.get('org-1'),
      ).pipe(
        Effect.provide(
          MongoOrganizationFiscalIdentityLayer.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(MongoClientTag, store.client),
                Layer.succeed(MongoDatabaseTag, store.db),
                Layer.succeed(EventSourceTag, 'auth'),
                Layer.succeed(EventBusTag, store.bus),
                Layer.succeed(OutboxMaxAttempts, 3),
              ),
            ),
          ),
        ),
      ),
    );
    expect(fiscal).toEqual(FISCAL);
  });
});

describe('the payment-link acceptance', () => {
  const acceptance = (store: Awaited<ReturnType<typeof storeWith>>) =>
    makeMongoOrganizationPaymentLinkAcceptance(
      store.client,
      store.db,
      'auth',
      store.bus,
      3,
    );

  it('reads false until the organization says otherwise', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    expect(await Effect.runPromise(acceptance(store).get('org-1'))).toBe(false);
  });

  it('is set by the organization and re-announced as the seller’s acceptsLink', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const port = acceptance(store);

    await Effect.runPromise(port.set('org-1', true));
    expect(await Effect.runPromise(port.get('org-1'))).toBe(true);
    expect(store.fake.read(OUTBOX_COLLECTION).at(-1)?.['event']).toMatchObject({
      data: { displayName: 'Demo Vendor', acceptsLink: true },
    });

    await Effect.runPromise(port.set('org-1', false));
    expect(await Effect.runPromise(port.get('org-1'))).toBe(false);
    expect(store.fake.read(OUTBOX_COLLECTION).at(-1)?.['event']).toMatchObject({
      data: { acceptsLink: false },
    });
  });

  it('answers NotFound for an organization nobody provisioned', async () => {
    const store = await storeWith();
    const port = acceptance(store);
    const notFound = Exit.fail(new NotFound({ entity: 'organization' }));
    expect(await Effect.runPromiseExit(port.set('org-9', true))).toEqual(
      notFound,
    );
    expect(await Effect.runPromiseExit(port.get('org-9'))).toEqual(notFound);
  });
});

describe('MongoOrganizationPaymentLinkAcceptanceLayer', () => {
  it('serves the port over the store it is given', async () => {
    const store = await storeWith();
    await write(store, { ...SEED, acceptsPaymentLink: true }, FIRST);
    const accepts = await Effect.runPromise(
      Effect.flatMap(OrganizationPaymentLinkAcceptanceTag, port =>
        port.get('org-1'),
      ).pipe(
        Effect.provide(
          MongoOrganizationPaymentLinkAcceptanceLayer.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(MongoClientTag, store.client),
                Layer.succeed(MongoDatabaseTag, store.db),
                Layer.succeed(EventSourceTag, 'auth'),
                Layer.succeed(EventBusTag, store.bus),
                Layer.succeed(OutboxMaxAttempts, 3),
              ),
            ),
          ),
        ),
      ),
    );
    expect(accepts).toBe(true);
  });
});

describe('the WhatsApp number', () => {
  const numbers = (store: Awaited<ReturnType<typeof storeWith>>) =>
    makeMongoOrganizationWhatsappNumber(
      store.client,
      store.db,
      'auth',
      store.bus,
      3,
    );

  it('reads none until the organization states one, then re-announces it', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const port = numbers(store);
    expect(await Effect.runPromise(port.get('org-1'))).toBe('');

    await Effect.runPromise(port.set('org-1', '+50255551234'));
    expect(await Effect.runPromise(port.get('org-1'))).toBe('+50255551234');
    expect(store.fake.read(OUTBOX_COLLECTION).at(-1)?.['event']).toMatchObject({
      data: { displayName: 'Demo Vendor', whatsappNumber: '+50255551234' },
    });
  });

  it('answers NotFound for an organization nobody provisioned', async () => {
    const store = await storeWith();
    const notFound = Exit.fail(new NotFound({ entity: 'organization' }));
    expect(
      await Effect.runPromiseExit(numbers(store).set('org-9', '+50255551234')),
    ).toEqual(notFound);
  });

  it('is served over the store it is given', async () => {
    const store = await storeWith();
    await write(store, { ...SEED, whatsappNumber: '+50255550000' }, FIRST);
    const number = await Effect.runPromise(
      Effect.flatMap(OrganizationWhatsappNumberTag, port =>
        port.get('org-1'),
      ).pipe(
        Effect.provide(
          MongoOrganizationWhatsappNumberLayer.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(MongoClientTag, store.client),
                Layer.succeed(MongoDatabaseTag, store.db),
                Layer.succeed(EventSourceTag, 'auth'),
                Layer.succeed(EventBusTag, store.bus),
                Layer.succeed(OutboxMaxAttempts, 3),
              ),
            ),
          ),
        ),
      ),
    );
    expect(number).toBe('+50255550000');
  });
});

describe('two writes of one organization in one millisecond', () => {
  it('stamps the second after the first, so neither is taken for the other', async () => {
    const store = await storeWith();
    await write(store, SEED, FIRST);
    const at = new Date(FIRST.getTime() + 1000);

    await Effect.runPromise(
      writeOrganization(
        store.client,
        store.db,
        { id: 'org-1', acceptsPaymentLink: true },
        'auth',
        at,
      ).pipe(
        Effect.provideService(EventBusTag, store.bus),
        Effect.provideService(OutboxMaxAttempts, 3),
      ),
    );
    await Effect.runPromise(
      writeOrganization(
        store.client,
        store.db,
        { id: 'org-1', acceptsPaymentLink: false },
        'auth',
        at,
      ).pipe(
        Effect.provideService(EventBusTag, store.bus),
        Effect.provideService(OutboxMaxAttempts, 3),
      ),
    );

    const stored = store.fake
      .read(ORGANIZATION_COLLECTION)
      .find(row => row['id'] === 'org-1');
    expect(stored?.['acceptsPaymentLink']).toBe(false);
    expect((stored?.['updatedAt'] as Date).getTime()).toBe(at.getTime() + 1);
  });
});
