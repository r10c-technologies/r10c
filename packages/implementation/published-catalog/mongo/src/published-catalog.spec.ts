import { describeEntityColumns } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  makeMongoUnitOfWork,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import {
  CATALOG_PUBLISHED,
  CATALOG_UNPUBLISHED,
  type CatalogPublication,
} from '@r10c/business-ts-catalog-contracts';
import {
  OfferingHoldsTag,
  PublishedCatalogTag,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import { describePublishedCatalogContract } from '@r10c/business-ts-marketplace-catalog/testing';
import { Cause, Effect, Exit, Layer } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  MongoOfferingHoldsLayer,
  MongoPublishedCatalogLayer,
  PROJECTION_COLLECTION,
  STAMP_COLLECTION,
} from './published-catalog.js';

/**
 * ⚠️ The guard these tests exist for is an **ordering** guard, not a
 * deduplication one. At-least-once delivery can land a redelivered
 * `catalog.unpublished` after a newer `catalog.published`, removing a listing
 * that is legitimately live — permanently, silently, with every probe green.
 *
 * What these cannot prove is the concurrent half: the fake runs one
 * transaction at a time, so two applies never conflict here. That is proven
 * against the live lab by a parallel burst (ADR 0063, #357).
 */

const PUBLICATION: CatalogPublication = {
  offeringId: 'offering-1',
  vendorId: 'org-1',
  name: 'A hand-thrown mug',
  amount: 24_900,
  currency: 'GTQ',
  availableHint: true,
  publishedAt: '2026-09-07T10:00:00.000Z',
  specificationId: 'spec-1',
  specificationVersion: 1,
  saleUnit: 'UN',
  quantityStep: 1,
  quantityMinimum: 1,
  pricePer: 100,
  tiers: [{ from: 10, amount: 22_000 }],
  code: 'product-013',
  description: 'Stoneware, glazed by hand.',
  brandId: 'product-brand-3',
  categoryId: 'product-category-7',
  media: [{ url: 'https://cdn.example/mug.jpg', alt: 'The mug, glazed blue' }],
  suggestedOfferingIds: ['offering-2'],
};

type Seed = Record<string, Record<string, unknown>[]>;

const world = (seed: Seed = {}) => {
  const fake = makeFakeMongoDb(seed);
  const layer = MongoPublishedCatalogLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MongoDatabaseTag, fake.db as Db),
        Layer.succeed(
          MongoUnitOfWorkTag,
          makeMongoUnitOfWork({ client: fake as never, db: fake.db as Db }),
        ),
      ),
    ),
  );
  const apply = (
    eventName: string,
    publication: Partial<CatalogPublication> = {},
  ) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const catalog = yield* PublishedCatalogTag;
        return yield* catalog.apply(eventName, {
          ...PUBLICATION,
          ...publication,
        });
      }).pipe(Effect.provide(layer)),
    );
  const markVendor = (vendorId: string, suspended: boolean) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const catalog = yield* PublishedCatalogTag;
        return yield* catalog.markVendor(vendorId, suspended);
      }).pipe(Effect.provide(layer)),
    );
  return {
    fake,
    apply,
    markVendor,
    get record() {
      return fake.read(PROJECTION_COLLECTION)[0];
    },
    get stamp() {
      return fake.read(STAMP_COLLECTION)[0];
    },
  };
};

const stampAt = (iso: unknown) => ({
  [STAMP_COLLECTION]: [{ offeringId: 'offering-1', publishedAt: iso }],
});

const at = (iso: string) => ({ publishedAt: iso });

const BOTH = Layer.mergeAll(
  MongoPublishedCatalogLayer,
  MongoOfferingHoldsLayer,
);

const layersOver = <Out, E>(
  fake: ReturnType<typeof makeFakeMongoDb>,
  layer: Layer.Layer<Out, E, MongoDatabaseTag | MongoUnitOfWorkTag>,
) => {
  const db = fake.db as Db;
  return layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MongoDatabaseTag, db),
        Layer.succeed(
          MongoUnitOfWorkTag,
          makeMongoUnitOfWork({ client: fake as never, db }),
        ),
      ),
    ),
  );
};

const flagOf =
  (fake: ReturnType<typeof makeFakeMongoDb>, flag: string) =>
  (offeringId: string) =>
    Promise.resolve(
      fake
        .read(PROJECTION_COLLECTION)
        .find(record => record['offeringId'] === offeringId)?.[flag] as
        boolean | undefined,
    );

describePublishedCatalogContract('the Mongo projection', async () => {
  const { fake } = world();
  const { catalog, holds } = await Effect.runPromise(
    Effect.provide(
      Effect.all({ catalog: PublishedCatalogTag, holds: OfferingHoldsTag }),
      layersOver(fake, BOTH),
    ),
  );
  return {
    catalog,
    holds,
    isListed: offeringId =>
      Promise.resolve(
        fake
          .read(PROJECTION_COLLECTION)
          .some(record => record['offeringId'] === offeringId),
      ),
    isSuspended: flagOf(fake, 'vendorSuspended'),
    isMarkedHeld: flagOf(fake, 'operatorHeld'),
  };
});

describe('the operator’s holds (ADR 0099)', () => {
  const holdsOver = (fake: ReturnType<typeof makeFakeMongoDb>) =>
    Effect.runPromise(
      Effect.provide(
        Effect.all({ catalog: PublishedCatalogTag, holds: OfferingHoldsTag }),
        layersOver(fake, BOTH),
      ),
    );
  const actor = { by: 'ada', at: new Date('2026-12-07T10:00:00.000Z') };

  it('answers a hold another operator won by the unique index as already held', async () => {
    const { fake } = world();
    const { catalog, holds } = await holdsOver(fake);
    await Effect.runPromise(catalog.apply(CATALOG_PUBLISHED, PUBLICATION));
    // The other operator's hold committed between this one's read and its
    // insert: the partial unique index on `heldFor` refuses the second.
    fake.failOn(
      'insertOne',
      Object.assign(new Error('E11000 duplicate key'), { code: 11000 }),
    );

    const raced = await Effect.runPromiseExit(
      holds.hold({ offeringId: 'offering-1', reason: 'x' }, actor),
    );

    expect(Exit.isFailure(raced) && Cause.squash(raced.cause)).toMatchObject({
      _tag: 'OfferingAlreadyHeld',
    });
  });

  it('fails to build when the holds’ indexes cannot be ensured', async () => {
    const { fake } = world();
    fake.failOn('createIndex', new Error('not primary'));
    await expect(
      Effect.runPromise(
        Effect.provide(
          OfferingHoldsTag,
          layersOver(fake, MongoOfferingHoldsLayer),
        ),
      ),
    ).rejects.toThrow();
  });

  it('reports a driver failure on every read and write', async () => {
    const { fake } = world();
    const { holds } = await holdsOver(fake);
    fake.failOn('findOne', new Error('replica set unreachable'));
    fake.failOn('find', new Error('replica set unreachable'));
    fake.failOn('updateOne', new Error('replica set unreachable'));

    for (const exit of [
      await Effect.runPromiseExit(
        holds.hold({ offeringId: 'o', reason: 'x' }, actor),
      ),
      await Effect.runPromiseExit(holds.release('h', actor)),
      await Effect.runPromiseExit(holds.heldAmong(['o'])),
    ])
      expect(exit._tag).toBe('Failure');
  });
});

describe('applying a publication', () => {
  it('writes the snapshot into an empty projection', async () => {
    const p = world();

    expect(await p.apply(CATALOG_PUBLISHED)).toBe('applied');
    expect(p.record).toMatchObject({
      id: 'offering-1',
      offeringId: 'offering-1',
      vendorId: 'org-1',
      name: 'A hand-thrown mug',
      amount: 24_900,
      currency: 'GTQ',
      availableHint: true,
      publishedAt: new Date('2026-09-07T10:00:00.000Z'),
      code: 'product-013',
      description: 'Stoneware, glazed by hand.',
      brandId: 'product-brand-3',
      categoryId: 'product-category-7',
      media: [
        { url: 'https://cdn.example/mug.jpg', alt: 'The mug, glazed blue' },
      ],
    });
  });

  it('replaces wholesale, so republishing leaves one record carrying none of the old', async () => {
    // ADR 0009: derived data with a partial update path drifts from its source
    // in ways nothing detects.
    const p = world({
      [PROJECTION_COLLECTION]: [
        {
          offeringId: 'offering-1',
          name: 'The old name',
          legacyMember: 'should not survive',
        },
      ],
    });

    await p.apply(CATALOG_PUBLISHED, { name: 'The corrected name' });

    expect(p.fake.read(PROJECTION_COLLECTION)).toHaveLength(1);
    expect(p.record?.['name']).toBe('The corrected name');
    expect(p.record).not.toHaveProperty('legacyMember');
  });

  it('removes the record on an unpublication, and removes nothing without failing', async () => {
    // Deleting nothing is what a redelivery looks like; failing would requeue
    // a message that succeeded until the broker quarantined it.
    const live = world({
      [PROJECTION_COLLECTION]: [{ offeringId: 'offering-1' }],
    });
    const empty = world();

    expect(await live.apply(CATALOG_UNPUBLISHED)).toBe('applied');
    expect(await empty.apply(CATALOG_UNPUBLISHED)).toBe('applied');
    expect(live.record).toBeUndefined();
  });

  it('reports a driver failure rather than swallowing it', async () => {
    // Swallowing it would acknowledge a message the projection never took.
    const p = world();
    p.fake.failOn('findOne', new Error('replica set unreachable'));

    await expect(p.apply(CATALOG_PUBLISHED)).rejects.toThrow();
  });

  it('reports a driver failure marking a seller', async () => {
    const p = world();
    p.fake.failOn('updateMany', new Error('replica set unreachable'));

    await expect(p.markVendor('vendor-1', true)).rejects.toThrow();
  });

  it('fails to build when the stamp index cannot be ensured', async () => {
    const p = world();
    p.fake.failOn('createIndex', new Error('not primary'));

    await expect(p.apply(CATALOG_PUBLISHED)).rejects.toThrow();
  });
});

describe('the ordering guard', () => {
  it('applies a publication newer than the stamp, and ignores an older one', async () => {
    const newer = world(stampAt(new Date('2026-09-07T09:00:00.000Z')));
    const older = world(stampAt(new Date('2026-09-07T11:00:00.000Z')));

    expect(await newer.apply(CATALOG_PUBLISHED)).toBe('applied');
    expect(await older.apply(CATALOG_PUBLISHED)).toBe('stale');
    expect(older.record).toBeUndefined();
  });

  /**
   * ⚠️ The failure this whole guard exists for: publish at 10:00, unpublish
   * at 10:30, republish at 11:00 — then the 10:30 unpublication is redelivered.
   */
  it('ignores a stale unpublication that would delete a live listing', async () => {
    const p = world();
    await p.apply(CATALOG_PUBLISHED, at('2026-09-07T11:00:00.000Z'));

    expect(
      await p.apply(CATALOG_UNPUBLISHED, at('2026-09-07T10:30:00.000Z')),
    ).toBe('stale');
    expect(p.record).toMatchObject({ offeringId: 'offering-1' });
  });

  it('re-applies an exact redelivery, because equal is not older', async () => {
    const p = world(stampAt(new Date(PUBLICATION.publishedAt)));

    expect(await p.apply(CATALOG_PUBLISHED)).toBe('applied');
  });

  it('treats a stamp with a non-date moment as no moment rather than trusting it', async () => {
    // A string would compare as `NaN`, false in every direction, which reads as
    // "always stale" and freezes the offering.
    const p = world(stampAt('2026-09-07T11:00:00.000Z'));

    expect(await p.apply(CATALOG_PUBLISHED)).toBe('applied');
  });
});

describe('the stamp, and the race it exists for', () => {
  /**
   * ⚠️ Measured against the running fleet: publishing and unpublishing 19ms
   * apart raced two outbox drains, the unpublication landed first and left
   * nothing behind, and the older publication that followed looked like a
   * first one. The storefront went on showing an unpublished offering.
   */
  it('does not resurrect an offering when an older publication arrives after the delete', async () => {
    const p = world();

    await p.apply(CATALOG_UNPUBLISHED, at('2026-09-07T10:00:01.000Z'));
    const late = await p.apply(
      CATALOG_PUBLISHED,
      at('2026-09-07T10:00:00.000Z'),
    );

    expect(late).toBe('stale');
    expect(p.record).toBeUndefined();
  });

  it('keeps the moment the offering came down, and moves it on a newer publication', async () => {
    // The guard orders, it does not freeze: a vendor who changes their mind
    // has to reach the storefront again.
    const p = world();

    await p.apply(CATALOG_UNPUBLISHED, at('2026-09-07T10:00:00.000Z'));
    expect(p.stamp).toEqual({
      offeringId: 'offering-1',
      publishedAt: new Date('2026-09-07T10:00:00.000Z'),
    });

    await p.apply(CATALOG_PUBLISHED, at('2026-09-07T11:00:00.000Z'));
    expect(p.record).toMatchObject({ offeringId: 'offering-1' });
    expect(p.stamp?.['publishedAt']).toEqual(
      new Date('2026-09-07T11:00:00.000Z'),
    );
  });

  it('never walks the stamp backwards on an older unpublication', async () => {
    const p = world(stampAt(new Date('2026-09-07T12:00:00.000Z')));

    await p.apply(CATALOG_UNPUBLISHED, at('2026-09-07T10:00:00.000Z'));

    expect(p.stamp?.['publishedAt']).toEqual(
      new Date('2026-09-07T12:00:00.000Z'),
    );
  });
});

describe('the payload and the record it is written into', () => {
  it('holds a member for every member of the publication', () => {
    // ⚠️ `CatalogPublication` is authored by one domain and projected into
    // another that may not import it. A member with no home on the entity is a
    // field the projector silently never writes.
    const columns = describeEntityColumns(PublishedOffering).map(
      column => column.name,
    );
    const publication: Record<keyof CatalogPublication, true> = {
      offeringId: true,
      vendorId: true,
      name: true,
      amount: true,
      currency: true,
      availableHint: true,
      publishedAt: true,
      specificationId: true,
      specificationVersion: true,
      saleUnit: true,
      quantityStep: true,
      quantityMinimum: true,
      pricePer: true,
      tiers: true,
      stockOfferingId: true,
      stockFactor: true,
      stockUnit: true,
      code: true,
      sku: true,
      description: true,
      brandId: true,
      categoryId: true,
      media: true,
      fitsDeviceModelIds: true,
      specKey: true,
      variantValues: true,
      kitComponents: true,
      suggestedOfferingIds: true,
      characteristics: true,
    };

    for (const member of Object.keys(publication)) {
      expect(
        columns,
        `CatalogPublication carries '${member}' and PublishedOffering has nowhere to put it`,
      ).toContain(member);
    }
  });

  it('writes a key for every member the publication carried', async () => {
    // The half the pin above cannot see: `serializeEntity` skips a `hidden` or
    // `readonly` accessor, which would drop a snapshot member with the mapping
    // still green.
    const p = world();
    await p.apply(CATALOG_PUBLISHED);

    for (const member of Object.keys(PUBLICATION)) {
      expect(
        p.record,
        `the publication carried '${member}' and the projected document does not`,
      ).toHaveProperty(member);
    }
  });

  it('stores the key a list orders prices by, derived from the quoted price', async () => {
    // Q249.00 the hundred is Q2,490.00 the thousand. A sort on `amount` would
    // rank it beside Q249.00 each (ADR 0082 §5).
    const p = world();
    await p.apply(CATALOG_PUBLISHED);

    expect(p.record).toHaveProperty('amountPerThousand', 249_000);
  });

  it('omits an absent optional rather than storing null, including one the vendor cleared', async () => {
    const p = world();
    await p.apply(CATALOG_PUBLISHED, at('2026-09-07T09:00:00.000Z'));

    await p.apply(CATALOG_PUBLISHED, {
      code: undefined,
      description: undefined,
      brandId: undefined,
      categoryId: undefined,
      media: undefined,
      fitsDeviceModelIds: undefined,
      suggestedOfferingIds: undefined,
    });

    const keys = Object.keys(p.record ?? {});
    for (const absent of [
      'code',
      'description',
      'brandId',
      'categoryId',
      'media',
      'fitsDeviceModelIds',
      'suggestedOfferingIds',
    ]) {
      expect(keys).not.toContain(absent);
    }
  });

  it('projects the phones the offering fits, as the array the storefront filters', async () => {
    const p = world();

    await p.apply(CATALOG_PUBLISHED, {
      fitsDeviceModelIds: ['device-model-1', 'device-model-2'],
    });

    expect(p.record?.['fitsDeviceModelIds']).toEqual([
      'device-model-1',
      'device-model-2',
    ]);
  });

  it("projects the media as plain url and alt values, in the vendor's order", async () => {
    const p = world();
    const media = [
      { url: 'https://cdn.example/front.jpg', alt: 'Front' },
      { url: 'https://cdn.example/back.jpg', alt: 'Back' },
    ];

    await p.apply(CATALOG_PUBLISHED, { media });

    expect(p.record?.['media']).toEqual(media);
  });
});
