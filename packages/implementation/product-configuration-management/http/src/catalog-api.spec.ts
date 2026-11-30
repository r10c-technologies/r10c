import {
  type EntityApiContext,
  EntityRepositoryFactoryTag,
  IdempotencyKeyTag,
} from '@entifix/business';
import {
  describeEntityStateRules,
  makeEntityEnvelope,
  toWireSelection,
} from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { EventSourceTag } from '@entifix/transactions';
import {
  OfferingCatalogTag,
  ProductOffering,
  ProductOfferingPrice,
  ProductSpecification,
  SpecificationCommandsTag,
} from '@r10c/business-ts-product-configuration-management';
import {
  makeInMemoryOfferingCatalog,
  makeInMemorySpecificationCommands,
} from '@r10c/business-ts-product-configuration-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  productOfferingApi,
  productOfferingPriceApi,
  productSpecificationApi,
} from './catalog-api.js';

const context: EntityApiContext = {
  organizationId: 'acme',
  links: {
    record: id => [{ rel: 'self', href: `/x/${String(id)}` }],
    collection: () => [],
  },
};

const offering = (id: string, status: ProductOffering['status']) =>
  Object.assign(new ProductOffering(`Offering ${id}`, 'spec-1'), {
    id,
    status,
  });

/** Two offerings, one priced and one not, both drafts naming one specification. */
const world = (tiers?: { from: number; amount: number }[]) => {
  const offerings = makeInMemoryEntityRepository([
    offering('priced', 'draft'),
    offering('unpriced', 'draft'),
    // At the revision a generic save names, as the lab's seed holds them.
    Object.assign(offering('revised', 'draft'), { revision: 1 }),
  ]);
  const prices = makeInMemoryEntityRepository([
    Object.assign(new ProductOfferingPrice(), {
      id: 'price-1',
      offeringId: 'priced',
      amount: 1999,
      currency: 'GTQ',
      tiers,
    }),
  ]);
  const versions = [
    { id: 'spec-1', lifecycleStatus: 'active' },
    { id: 'spec-draft', lifecycleStatus: 'in-design' },
    { id: 'spec-old', lifecycleStatus: 'retired' },
  ] as const;
  const specifications = makeInMemoryEntityRepository(
    versions.map(({ id, lifecycleStatus }) =>
      Object.assign(new ProductSpecification('product-001', 'A widget'), {
        id,
        specKey: id === 'spec-1' ? 'product-001' : 'product-002',
        version: 1,
        lifecycleStatus,
        // The revision the commands hold a seeded version at.
        revision: 1,
      }),
    ),
  );
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: entity =>
        Effect.succeed(
          (entity as unknown) === ProductOffering
            ? offerings
            : (entity as unknown) === ProductOfferingPrice
              ? prices
              : specifications,
        ),
    }),
    Layer.succeed(
      OfferingCatalogTag,
      makeInMemoryOfferingCatalog(
        {
          acme: [
            { id: 'priced', status: 'draft' },
            { id: 'unpriced', status: 'draft' },
          ],
        },
        { acme: [{ id: 'price-1' }] },
      ),
    ),
    Layer.succeed(
      SpecificationCommandsTag,
      makeInMemorySpecificationCommands({
        acme: versions.map(({ id, lifecycleStatus }) => ({
          id,
          specKey: id === 'spec-1' ? 'product-001' : 'product-002',
          version: 1,
          lifecycleStatus,
        })),
      }),
    ),
    Layer.succeed(EventSourceTag, 'marketplace-admin'),
  );
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      Effect.result(
        Effect.provide(effect, layer as never),
      ) as unknown as Effect.Effect<
        { _tag: string; success?: unknown; failure?: unknown },
        never,
        never
      >,
    );
};

const [
  publish,
  unpublish,
  setSaleUnit,
  drawOnStock,
  setKit,
  setVariant,
  setSuggestions,
  setCharacteristicValues,
] = productOfferingApi.options.useCases;
const [setPriceTiers] = productOfferingPriceApi.options.useCases;
const [release, revise, retire, obsolete, setCharacteristics] =
  productSpecificationApi.options.useCases;
const updating = { ...context, verb: 'update' as const };
const selected = (...ids: string[]) => ({
  payload: { selection: toWireSelection({ mode: 'ids', ids: new Set(ids) }) },
});

describe('the catalog declarations', () => {
  it('bind every endpoint to the caller’s organization', () => {
    for (const api of [
      productSpecificationApi,
      productOfferingApi,
      productOfferingPriceApi,
    ]) {
      expect(api.options.guard).toEqual({ kind: 'organization' });
    }
    expect(productSpecificationApi.options.override.create.idempotent).toBe(
      'unit',
    );
  });
});

describe('a specification', () => {
  const create = (media: unknown[], key?: string) => {
    const handler = productSpecificationApi.options.override.create.handler(
      {
        payload: makeEntityEnvelope(
          ProductSpecification,
          Object.assign(new ProductSpecification(), {
            name: 'A widget',
            media,
          }),
        ),
      },
      context,
    );
    return key === undefined
      ? handler
      : Effect.provideService(handler, IdempotencyKeyTag, key);
  };

  it('is created under its key, and refused media writes nothing', async () => {
    const run = world();

    const created = await run(create([], 'key-1'));
    const refused = await run(create([{ url: 'http://x', alt: 'x' }]));

    expect(created).toMatchObject({ _tag: 'Success' });
    expect(refused).toMatchObject({
      _tag: 'Failure',
      failure: { code: 'mediaNotHttps' },
    });
  });

  it('is checked for its media on update too', async () => {
    const run = world();
    const prepare = productSpecificationApi.options.prepare;

    expect(
      await run(
        prepare(
          Object.assign(new ProductSpecification(), {
            media: [{ url: 'https://x/a.png' }],
          }),
          updating,
        ),
      ),
    ).toMatchObject({ failure: { code: 'mediaAltMissing' } });
  });

  it('refuses universal beside a model, on create and on update', async () => {
    const run = world();
    const fits = ['device-model-1', 'universal'];
    const handler = productSpecificationApi.options.override.create.handler(
      {
        payload: makeEntityEnvelope(
          ProductSpecification,
          Object.assign(new ProductSpecification(), {
            name: 'A case',
            fitsDeviceModelIds: fits,
          }),
        ),
      },
      context,
    );

    expect(await run(handler)).toMatchObject({
      failure: { code: 'deviceModelUniversalNotAlone' },
    });
    expect(
      await run(
        productSpecificationApi.options.prepare(
          Object.assign(new ProductSpecification(), {
            fitsDeviceModelIds: fits,
          }),
          updating,
        ),
      ),
    ).toMatchObject({ failure: { code: 'deviceModelUniversalNotAlone' } });
  });
});

describe('a specification version', () => {
  it('is created as the first version of its own series, in design', async () => {
    const run = world();

    const created = await run(
      productSpecificationApi.options.override.create.handler(
        {
          payload: makeEntityEnvelope(
            ProductSpecification,
            Object.assign(new ProductSpecification(), {
              name: 'A widget',
              lifecycleStatus: 'active',
              version: 9,
            }),
          ),
        },
        context,
      ),
    );

    expect(created).toMatchObject({
      success: {
        data: {
          code: 'product-001',
          specKey: 'product-001',
          version: 1,
          lifecycleStatus: 'in-design',
        },
      },
    });
  });

  it('carries the lifecycle across, so the store refuses a version out of design', async () => {
    const run = world();
    const body = (id: string) =>
      Object.assign(new ProductSpecification('', 'Renamed'), {
        id,
        lifecycleStatus: 'obsolete',
      });

    const edited = await run(
      productSpecificationApi.options.prepare(body('spec-draft'), updating),
    );
    const released = await run(
      productSpecificationApi.options.prepare(body('spec-1'), updating),
    );

    expect(edited).toMatchObject({
      success: {
        name: 'Renamed',
        code: 'product-001',
        lifecycleStatus: 'in-design',
      },
    });
    // The stored state, not the body's: the entity's `writableWhen` then
    // refuses it in the write itself (ADR 0029 §7).
    expect(released).toMatchObject({
      success: { lifecycleStatus: 'active' },
    });
    expect(describeEntityStateRules(ProductSpecification)).toEqual({
      writableWhen: { member: 'lifecycleStatus', in: ['in-design'] },
      deletableWhen: { member: 'lifecycleStatus', in: ['in-design'] },
      readOnlyReasonKey: 'entity:product-specification.readOnly',
    });
  });

  it('is released, revised, retired and made obsolete by its verbs', async () => {
    const run = world();

    const released = await run(
      release.handler({ params: { id: 'spec-draft' } }, context),
    );
    const next = await run(
      revise.handler({ params: { id: 'spec-1' } }, context),
    );
    const retired = await run(
      retire.handler({ params: { id: 'spec-1' } }, context),
    );
    const obsoleted = await run(
      obsolete.handler({ params: { id: 'spec-old' } }, context),
    );

    expect(released).toMatchObject({
      success: { data: { id: 'spec-draft', lifecycleStatus: 'active' } },
    });
    expect(next).toMatchObject({
      success: {
        data: {
          specKey: 'product-001',
          version: 2,
          lifecycleStatus: 'in-design',
        },
      },
    });
    expect(retired).toMatchObject({
      success: { data: { lifecycleStatus: 'retired' } },
    });
    expect(obsoleted).toMatchObject({
      success: { data: { lifecycleStatus: 'obsolete' } },
    });
  });

  it('is deleted only while in design', async () => {
    const run = world();
    const remove = (id: string) =>
      run(
        productSpecificationApi.options.override.delete.handler(
          { params: { id } },
          context,
        ),
      );

    expect(await remove('spec-draft')).toMatchObject({
      success: {
        meta: { type: 'entity', entity: 'product-specification' },
        data: { id: 'spec-draft' },
      },
    });
    expect(await remove('spec-1')).toMatchObject({
      failure: { code: 'unavailableInState', member: 'lifecycleStatus' },
    });
    expect(await remove('spec-draft')).toMatchObject({
      failure: { code: 'notFound' },
    });
  });
});

describe('an offering', () => {
  it('publishes one record, and refuses one with no price', async () => {
    const run = world();

    const published = await run(
      publish.handler({ params: { id: 'priced' } }, context),
    );
    const refused = await run(
      publish.handler({ params: { id: 'unpriced' } }, context),
    );

    expect(published).toMatchObject({
      success: { data: { id: 'priced', status: 'published' } },
    });
    expect(refused).toMatchObject({ failure: { code: 'offeringHasNoPrice' } });
  });

  it('publishes a selection row by row, and refuses a body that is not one', async () => {
    const run = world();

    const outcomes = await run(
      publish.bulk?.(selected('priced', 'unpriced'), context) ??
        Effect.die('no bulk'),
    );
    const malformed = await run(
      unpublish.bulk?.({ payload: { selection: 'all' } }, context) ??
        Effect.die('no bulk'),
    );

    expect(outcomes).toMatchObject({
      success: {
        meta: { type: 'bulkOutcome', entity: 'product-offering' },
        data: [
          { id: 'priced', ok: true },
          { id: 'unpriced', ok: false, code: 'offeringHasNoPrice' },
        ],
      },
    });
    expect(malformed).toMatchObject({ failure: { code: 'invalidBody' } });
  });

  it('keeps the stored status across a save, whatever the body said', async () => {
    const run = world();

    const saved = await run(
      productOfferingApi.options.prepare(offering('priced', 'published'), {
        ...context,
        verb: 'update',
      }),
    );

    expect(saved).toMatchObject({ success: { status: 'draft' } });
  });

  it('sets its unit while never published, and answers the record reset to one of it', async () => {
    const run = world();

    const set = await run(
      setSaleUnit.handler(
        { params: { id: 'priced' }, payload: { saleUnit: 'M' } },
        context,
      ),
    );

    expect(set).toMatchObject({
      success: {
        data: {
          id: 'priced',
          saleUnit: 'M',
          quantityStep: 1000,
          quantityMinimum: 1000,
        },
      },
    });
  });

  it('draws on another offering’s stock, and answers the record', async () => {
    const run = world();

    const drawn = await run(
      drawOnStock.handler(
        {
          params: { id: 'unpriced' },
          payload: { stockOfferingId: 'priced', stockFactor: 12 },
        },
        context,
      ),
    );

    expect(drawn).toMatchObject({
      success: {
        data: { id: 'unpriced', stockOfferingId: 'priced', stockFactor: 12 },
      },
    });
  });
});

describe('a kit', () => {
  it('records which offerings one of this holds, and answers the record', async () => {
    const run = world();

    const set = await run(
      setKit.handler(
        {
          params: { id: 'unpriced' },
          payload: { components: [{ offeringId: 'priced', quantity: 2 }] },
        },
        context,
      ),
    );

    expect(set).toMatchObject({
      success: { data: { id: 'unpriced', kitSize: 1 } },
    });
  });
});

describe('a variant', () => {
  it('records which colour of its product an offering is, and answers the record', async () => {
    const run = world();

    const set = await run(
      setVariant.handler(
        {
          params: { id: 'priced' },
          payload: { variantValues: [{ axis: 'color', value: 'azul' }] },
        },
        context,
      ),
    );

    expect(set).toMatchObject({
      success: {
        data: {
          id: 'priced',
          variantValues: [{ axis: 'color', value: 'azul' }],
        },
      },
    });
  });
});

describe('suggestions', () => {
  it('records what to suggest beside an offering, and answers the record', async () => {
    const run = world();

    const set = await run(
      setSuggestions.handler(
        { params: { id: 'unpriced' }, payload: { offeringIds: ['priced'] } },
        context,
      ),
    );

    expect(set).toMatchObject({
      success: { data: { id: 'unpriced', suggestedOfferingIds: ['priced'] } },
    });
  });
});

describe('characteristics', () => {
  it('are declared on a version in design, and stated on an offering against its pin', async () => {
    const run = world();

    const declared = await run(
      setCharacteristics.handler(
        {
          params: { id: 'spec-draft' },
          payload: {
            characteristics: [
              { code: 'length', label: 'Largo', valueType: 'number', unit: 'mm' },
            ],
          },
        },
        context,
      ),
    );
    expect(declared).toMatchObject({ success: { data: { id: 'spec-draft' } } });

    const stated = await run(
      setCharacteristicValues.handler(
        { params: { id: 'revised' }, payload: { values: [] } },
        context,
      ),
    );
    expect(stated).toMatchObject({ success: { data: { id: 'revised' } } });
  });
});

describe('a price', () => {
  const price = (pricePer: number) =>
    Object.assign(new ProductOfferingPrice('priced', 750, 'GTQ'), {
      pricePer,
    }) as ProductOfferingPrice;

  it('is stored for one, a hundred or a thousand units', async () => {
    const run = world();

    const saved = await run(
      productOfferingPriceApi.options.prepare(price(100), updating),
    );

    expect(saved).toMatchObject({ success: { pricePer: 100 } });
  });

  it('is refused for any other quantity', async () => {
    const run = world();

    const refused = await run(
      productOfferingPriceApi.options.prepare(price(12), updating),
    );

    expect(refused).toMatchObject({ failure: { code: 'pricePerInvalid' } });
  });
});

describe('a price’s tiers', () => {
  const setTiers = (tiers: { from: number; amount: number }[]) =>
    setPriceTiers.handler(
      { params: { id: 'price-1' }, payload: { tiers } },
      context,
    );

  it('are set by their verb and answered with the record', async () => {
    const run = world();

    const set = await run(setTiers([{ from: 10, amount: 1800 }]));

    expect(set).toMatchObject({
      success: {
        data: { id: 'price-1', tiers: [{ from: 10, amount: 1800 }] },
      },
    });
  });

  it('are refused when one is no cheaper than the price', async () => {
    const run = world();

    expect(await run(setTiers([{ from: 10, amount: 1999 }]))).toMatchObject({
      failure: { code: 'priceTiersInvalid', index: 0, problem: 'notCheaper' },
    });
  });

  it('survive a save that names none, and refuse a base lowered under them', async () => {
    const run = world([{ from: 10, amount: 1800 }]);
    const saving = (amount: number) =>
      Object.assign(new ProductOfferingPrice('priced', amount, 'GTQ'), {
        id: 'price-1',
      });

    const kept = await run(
      productOfferingPriceApi.options.prepare(saving(2100), updating),
    );
    const lowered = await run(
      productOfferingPriceApi.options.prepare(saving(1800), updating),
    );

    expect(kept).toMatchObject({
      success: { tiers: [expect.objectContaining({ from: 10, amount: 1800 })] },
    });
    expect(lowered).toMatchObject({
      failure: { code: 'priceTiersInvalid', problem: 'notCheaper' },
    });
  });
});
