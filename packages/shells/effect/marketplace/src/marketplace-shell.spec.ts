import { generateKeyPairSync } from 'node:crypto';

import { EntityRepositoryFactoryTag } from '@entifix/business';
import {
  makeInMemoryEntityRepository,
  makeRecordingEventBus,
} from '@entifix/testing-unit';
import { EventBusTag } from '@entifix/transactions';
import {
  type CatalogPublication,
  catalogPublishedEvent,
} from '@r10c/business-ts-catalog-contracts';
import { DictionaryTerm } from '@r10c/business-ts-catalog-reference';
import {
  OfferingRatingsTag,
  type PublishedCatalog,
  PublishedCatalogTag,
  PurchaseAffinityTag,
} from '@r10c/business-ts-marketplace-catalog';
import {
  makeInMemoryOfferingRatings,
  makeInMemoryPurchaseAffinity,
} from '@r10c/business-ts-marketplace-catalog/testing';
import {
  type PublishedVendors,
  PublishedVendorsTag,
} from '@r10c/business-ts-marketplace-vendor';
import { organizationAnnouncedEvent } from '@r10c/business-ts-party-contracts';
import {
  configurationRows,
  fleetConfigurationOf,
} from '@r10c/shells-effect-service';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  affinitySubscription,
  makeAppLayer,
  marketplaceComposition,
  ratingSubscription,
  startFoldingRatings,
  startLearningAffinity,
  startProjecting,
  startProjectingVendors,
} from './index.js';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const CONFIGURATION = fleetConfigurationOf({
  jwt: configurationRows({
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    keyId: 'spec-key',
  }),
  mongo: configurationRows({
    uri: 'mongodb://127.0.0.1:1/?directConnection=true',
    db: 'marketplace',
  }),
  idempotency: configurationRows({ retentionMs: 60_000 }),
  rabbitmq: configurationRows({ uri: 'amqp://127.0.0.1:1' }),
  amqp: configurationRows({ uri: 'amqp://127.0.0.1:1' }),
  marketplace: configurationRows({ affinityMinOrders: 2, ratingsMinCount: 3 }),
});

const seed = Effect.void;

describe('the marketplace shell', () => {
  it('composes from its configuration without dialling anything', async () => {
    const layer = await Effect.runPromise(
      marketplaceComposition({ seed })(CONFIGURATION),
    );

    expect(Layer.isLayer(layer)).toBe(true);
  });

  it('refuses a configuration with no store, at boot', async () => {
    const exit = await Effect.runPromiseExit(
      marketplaceComposition({ seed })(
        fleetConfigurationOf({ ...CONFIGURATION.plain, mongo: [] }),
      ),
    );

    expect(exit._tag).toBe('Failure');
  });

  it('offers the booted composition as a layer', () => {
    expect(Layer.isLayer(makeAppLayer({ seed }))).toBe(true);
  });
});

describe('the two projections', () => {
  /**
   * Both projections' doubles, recording every write in order. `standings`
   * is what the vendor projection answers each time it is asked, in turn —
   * the last one repeating.
   */
  const doubles = (standings: readonly boolean[] = [false]) => {
    const applied: unknown[] = [];
    let asked = 0;
    const catalog = {
      apply: (
        name: string,
        publication: unknown,
        vocabulary: unknown,
        vendorSuspended: unknown,
      ) =>
        Effect.sync(() => {
          applied.push([name, publication, vocabulary, vendorSuspended]);
        }),
      markVendor: (vendorId: string, suspended: boolean) =>
        Effect.sync(() => {
          applied.push(['mark', vendorId, suspended]);
        }),
    } as unknown as PublishedCatalog;
    const vendors = {
      apply: (announcement: unknown) =>
        Effect.sync(() => {
          applied.push(announcement);
        }),
      suspended: () =>
        Effect.sync(
          () => standings[Math.min(asked++, standings.length - 1)] ?? false,
        ),
    } as unknown as PublishedVendors;
    return { applied, catalog, vendors };
  };

  it('applies a publication and an announcement off the bus', async () => {
    const bus = makeRecordingEventBus();
    const { applied, catalog, vendors } = doubles();
    const publication: CatalogPublication = {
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
      pricePer: 1,
      characteristics: [
        {
          code: 'rosca',
          label: 'Rosca',
          value: 'M8',
          valueType: 'enum',
          termId: 'term-thread',
        },
        { code: 'calibre', label: 'Calibre', value: '12', valueType: 'string' },
      ],
    };
    const terms = makeInMemoryEntityRepository([
      Object.assign(new DictionaryTerm('threadDesignation', 'enum'), {
        id: 'term-thread',
        values: ['M6', 'M8'],
      }),
    ]);
    const announcement = {
      organizationId: 'org-1',
      displayName: 'Demo Vendor',
      announcedAt: '2026-10-23T10:00:00.000Z',
      acceptsCod: false,
      holdsStock: true,
      acceptsLink: false,
      whatsappNumber: '',
      sampleStore: false,
      suspended: false,
      fiscal: {
        taxId: '10000003',
        legalName: 'Demo Vendor, S.A.',
        taxRegime: 'general',
        establishmentCode: '1',
      },
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startProjecting;
        yield* startProjectingVendors;
        // Lazily: the double picks its subscribers when `deliver` is called.
        yield* Effect.suspend(() =>
          bus.deliver(catalogPublishedEvent(publication, 'marketplace-admin')),
        );
        yield* Effect.suspend(() =>
          bus.deliver(organizationAnnouncedEvent(announcement, 'auth')),
        );
      }).pipe(
        Effect.provideService(EventBusTag, bus),
        Effect.provideService(PublishedCatalogTag, catalog),
        Effect.provideService(PublishedVendorsTag, vendors),
        Effect.provideService(EntityRepositoryFactoryTag, {
          for: () => Effect.succeed(terms),
        }),
      ),
    );

    expect(applied).toEqual([
      [
        'catalog.published',
        expect.objectContaining({ offeringId: 'offering-1' }),
        // The terms its characteristics name, read from this slice's own
        // dictionary for the projection to tokenize against (ADR 0014).
        new Map([
          [
            'term-thread',
            {
              id: 'term-thread',
              code: 'threadDesignation',
              valueType: 'enum',
              values: ['M6', 'M8'],
            },
          ],
        ]),
        // The seller's standing, as the vendor projection holds it.
        false,
      ],
      expect.objectContaining({ organizationId: 'org-1' }),
      // Every offering of the seller, marked as the projection now holds it.
      ['mark', 'org-1', false],
    ]);
  });

  it('marks the seller when a suspension lands between its read and its write (ADR 0097)', async () => {
    const bus = makeRecordingEventBus();
    const { applied, catalog, vendors } = doubles([false, true]);

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startProjecting;
        yield* Effect.suspend(() =>
          bus.deliver(
            catalogPublishedEvent(
              {
                offeringId: 'offering-2',
                vendorId: 'org-1',
                name: 'A mug',
                amount: 100,
                currency: 'GTQ',
                availableHint: true,
                publishedAt: '2026-09-07T10:00:00.000Z',
                specificationId: 'spec-1',
                specificationVersion: 1,
                saleUnit: 'UN',
                quantityStep: 1,
                quantityMinimum: 1,
                pricePer: 1,
              },
              'marketplace-admin',
            ),
          ),
        );
      }).pipe(
        Effect.provideService(EventBusTag, bus),
        Effect.provideService(PublishedCatalogTag, catalog),
        Effect.provideService(PublishedVendorsTag, vendors),
        Effect.provideService(EntityRepositoryFactoryTag, {
          for: () => Effect.succeed(makeInMemoryEntityRepository([])),
        }),
      ),
    );

    expect(applied).toEqual([
      ['catalog.published', expect.anything(), expect.anything(), false],
      ['mark', 'org-1', true],
    ]);
  });
});

describe('the purchase-affinity folds', () => {
  const line = (offeringId: string) => ({
    offeringId,
    name: offeringId,
    specificationId: 'spec-1',
    specificationVersion: 1,
    amount: 10,
    pricePer: 1,
    saleUnit: 'UN',
    quantity: 1,
    lineTotal: 10,
    currency: 'GTQ',
    kind: 'good',
    taxTreatment: 'taxed',
    taxRate: 0.12,
    taxableBase: 9,
    taxAmount: 1,
  });
  const orderEvent = (name: string, orderId: string, offeringIds: string[]) =>
    ({
      id: `${orderId}:${name}`,
      name,
      at: new Date('2026-11-29T10:00:00.000Z'),
      source: 'order',
      data: {
        id: orderId,
        vendorId: 'org-1',
        groupId: 'g-1',
        paymentMethod: 'card',
        status: 'placed',
        items: offeringIds.map(line),
        sellerTax: {
          taxId: '1',
          legalName: 'Org',
          taxRegime: 'general',
          establishmentCode: '1',
        },
        netAmount: 9,
        taxAmount: 1,
        totalAmount: 10,
        currency: 'GTQ',
      },
    }) as unknown as Parameters<
      ReturnType<typeof makeRecordingEventBus>['deliver']
    >[0];


  it('binds a work queue for each name, under this slice', () => {
    expect(affinitySubscription('order.placed')).toEqual({
      slice: 'marketplace',
      pattern: 'order.placed',
      mode: 'work',
      maxAttempts: 5,
    });
  });

  it('counts a paid order, never one cancelled before its payment, and lets a single line through', async () => {
    const bus = makeRecordingEventBus();
    const affinity = makeInMemoryPurchaseAffinity();

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startLearningAffinity;
        yield* Effect.suspend(() =>
          bus.deliver(orderEvent('order.placed', 'o-1', ['case', 'film'])),
        );
        yield* Effect.suspend(() =>
          bus.deliver(orderEvent('order.placed', 'o-2', ['case', 'film'])),
        );
        yield* Effect.suspend(() =>
          bus.deliver(orderEvent('order.cancelled', 'o-2', ['case', 'film'])),
        );
        yield* Effect.suspend(() =>
          bus.deliver(orderEvent('order.placed', 'o-3', ['case'])),
        );
        // Paid for: o-1 by capture, o-2 by its seller; o-3 holds no pair.
        yield* Effect.suspend(() =>
          bus.deliver({
            id: 'pay-1:captured',
            name: 'payment.captured',
            at: new Date('2026-11-29T10:00:00.000Z'),
            source: 'payment',
            data: {
              paymentId: 'pay-1',
              groupId: 'g-1',
              allocations: ['o-1', 'o-3'].map(orderId => ({
                orderId,
                vendorId: 'org-1',
                amount: 10,
                taxableBase: 9,
                taxAmount: 1,
                taxRegime: 'general',
              })),
              amount: 20,
              currency: 'GTQ',
              paymentMethod: 'card',
              decidedAt: '2026-11-29T10:00:00.000Z',
            },
          } as unknown as Parameters<typeof bus.deliver>[0]),
        );
        yield* Effect.suspend(() =>
          bus.deliver(
            orderEvent('order.payment-confirmed', 'o-2', ['case', 'film']),
          ),
        );
      }).pipe(
        Effect.provideService(EventBusTag, bus),
        Effect.provideService(PurchaseAffinityTag, affinity),
      ),
    );

    expect(affinity.counts.get('org-1/case/film')).toBe(1);
  });
});

describe('the offering-rating fold (ADR 0094)', () => {
  const rated = (id: string, stars: number, version: number) =>
    ({
      id,
      name: 'order.rated',
      at: new Date('2026-12-03T10:00:00.000Z'),
      source: 'order',
      version,
      data: {
        id: 'o-1:x',
        orderId: 'o-1',
        offeringId: 'x',
        vendorId: 'org-1',
        stars,
      },
    }) as unknown as Parameters<
      ReturnType<typeof makeRecordingEventBus>['deliver']
    >[0];

  it('binds one work queue, and folds a rating and its replacement', async () => {
    expect(ratingSubscription).toEqual({
      slice: 'marketplace',
      pattern: 'order.rated',
      mode: 'work',
      maxAttempts: 5,
    });
    const bus = makeRecordingEventBus();
    const ratings = makeInMemoryOfferingRatings();

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startFoldingRatings;
        yield* Effect.suspend(() => bus.deliver(rated('e1', 5, 1)));
        yield* Effect.suspend(() => bus.deliver(rated('e2', 3, 2)));
        yield* Effect.suspend(() => bus.deliver(rated('e1', 5, 1)));
      }).pipe(
        Effect.provideService(EventBusTag, bus),
        Effect.provideService(OfferingRatingsTag, ratings),
      ),
    );

    expect(await Effect.runPromise(ratings.summariesOf(['x'], 1))).toEqual([
      { offeringId: 'x', average: 3, count: 1 },
    ]);
  });
});
