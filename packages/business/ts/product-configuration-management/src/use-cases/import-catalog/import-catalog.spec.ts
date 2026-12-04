import { EntityRepositoryFactoryTag } from '@entifix/business';
import { describeEntityUseCases } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Cause, Effect, Exit, Layer, Option } from 'effect';
import { describe, expect, it } from 'vitest';

import { CatalogImport } from '../../entities/catalog-import/catalog-import.entity.js';
import { ProductOffering } from '../../entities/product-offering/product-offering.entity.js';
import { ProductOfferingPrice } from '../../entities/product-offering-price/product-offering-price.entity.js';
import { ProductSpecification } from '../../entities/product-specification/product-specification.entity.js';
import { CatalogImportCommandsTag } from '../../ports/catalog-import.js';
import { makeInMemoryCatalogImportCommands } from '../../testing/in-memory-catalog-import.js';
import type { ImportRow } from '../../values/import-sheet.js';
import { contentHashOf } from '../../values/specification-lifecycle.js';
import {
  IMPORT_CATALOG,
  type ImportCatalogPayload,
  ImportCatalogUC,
} from './import-catalog.uc.js';

const AT = new Date('2026-11-25T10:00:00.000Z');

const row = (
  rowNumber: number,
  overrides: Partial<ImportRow> = {},
): ImportRow => ({
  rowNumber,
  name: `Product ${String(rowNumber)}`,
  amount: 1500,
  currency: 'GTQ',
  pricePer: 1,
  saleUnit: 'UN',
  quantityStep: 1,
  quantityMinimum: 1,
  ...overrides,
});

const stored = (
  name: string,
  lifecycleStatus: ProductSpecification['lifecycleStatus'],
) =>
  Object.assign(new ProductSpecification('product-900', name), {
    id: `s-${name}-${String(lifecycleStatus)}`,
    lifecycleStatus,
  });

const world = (
  specifications: ProductSpecification[] = [],
  catalog: {
    readonly offerings?: ProductOffering[];
    readonly prices?: ProductOfferingPrice[];
  } = {},
) => {
  const commands = makeInMemoryCatalogImportCommands();
  const repositories = new Map<unknown, unknown[]>([
    [ProductOffering, catalog.offerings ?? []],
    [ProductOfferingPrice, catalog.prices ?? []],
  ]);
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: (entity: unknown) =>
        Effect.succeed(
          makeInMemoryEntityRepository(
            (repositories.get(entity) ?? specifications) as never[],
          ),
        ),
    }),
    Layer.succeed(CatalogImportCommandsTag, commands),
  );
  const run = (
    payload: Partial<ImportCatalogPayload> & Pick<ImportCatalogPayload, 'rows'>,
    options: { readonly key?: string; readonly maxRows?: number } = {},
  ) =>
    Effect.runPromiseExit(
      ImportCatalogUC.run({
        organizationId: 'acme',
        key: options.key ?? 'import-1',
        source: 'marketplace-admin',
        at: AT,
        maxRows: options.maxRows ?? 500,
        payload: { fileName: 'catalog.csv', mode: 'draft', ...payload },
      }).pipe(Effect.provide(layer)),
    );
  return { commands, run };
};

const valueOf = <A>(exit: Exit.Exit<A, unknown>): A => {
  if (!Exit.isSuccess(exit)) throw new Error(String(exit.cause));
  return exit.value;
};

const codeOf = (exit: Exit.Exit<unknown, unknown>) => {
  if (!Exit.isFailure(exit)) throw new Error('expected a failure');
  return (
    Option.getOrThrow(Cause.findErrorOption(exit.cause)) as {
      readonly code: string;
    }
  ).code;
};

const messageOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? (
        Option.getOrThrow(Cause.findErrorOption(exit.cause)) as {
          readonly message: string;
        }
      ).message
    : undefined;

describe('the import verb', () => {
  it('is unbound, opened by its wizard, under its own permission', () => {
    const [descriptor] = describeEntityUseCases(CatalogImport);

    expect(descriptor).toMatchObject({
      key: 'import',
      binding: 'unbound',
      form: 'catalog-import',
    });
    expect(IMPORT_CATALOG).toBe(
      'product-configuration-management:catalog-import:import',
    );
  });
});

describe('importing a sheet as drafts', () => {
  it('writes each row as a product in design, a draft offering and its price', async () => {
    const { commands, run } = world();

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            description: 'Zinc',
            brandId: 'b-1',
            categoryId: 'c-1',
            fitsDeviceModelIds: ['universal'],
            imageUrl: 'https://media.example.test/a.png',
            tiers: [{ from: 10, amount: 1200 }],
          }),
          row(3, {
            saleUnit: 'M',
            quantityStep: 500,
            quantityMinimum: 1000,
            pricePer: 100,
          }),
        ],
      }),
    );

    expect(record).toMatchObject({
      id: 'import-1',
      fileName: 'catalog.csv',
      mode: 'draft',
      status: 'completed',
      rowCount: 2,
      createdCount: 2,
      rejectedCount: 0,
      importedAt: AT,
    });
    expect(record.rejections).toBeUndefined();
    const [first, second] = commands.state.rows;
    expect(first?.specification).toMatchObject({
      code: 'product-001',
      name: 'Product 2',
      version: 1,
      lifecycleStatus: 'in-design',
      description: 'Zinc',
      brandId: 'b-1',
      categoryId: 'c-1',
      fitsDeviceModelIds: ['universal'],
    });
    expect(first?.specification.media).toEqual([
      expect.objectContaining({
        url: 'https://media.example.test/a.png',
        alt: 'Product 2',
      }),
    ]);
    expect(first?.offering).toMatchObject({
      status: 'draft',
      saleUnit: 'UN',
      specificationId: first?.specification.id,
    });
    expect(first?.price).toMatchObject({
      offeringId: first?.offering.id,
      amount: 1500,
      currency: 'GTQ',
      tiers: [{ from: 10, amount: 1200 }],
    });
    expect(second?.offering).toMatchObject({
      saleUnit: 'M',
      quantityStep: 500,
      quantityMinimum: 1000,
    });
    expect(second?.price.pricePer).toBe(100);
    expect(second?.price.tiers).toBeUndefined();
    expect(second?.specification.media).toBeUndefined();
    expect(commands.state.announced).toEqual([]);
  });

  it('refuses a sheet past the cap before writing a row', async () => {
    const { commands, run } = world();

    const exit = await run({ rows: [row(2), row(3)] }, { maxRows: 1 });

    expect(codeOf(exit)).toBe('importTooLarge');
    expect(messageOf(exit)).toBe(
      'an import takes at most 1 rows; this one has 2',
    );
    expect(commands.state.rows).toHaveLength(0);
  });
});

describe('importing a sheet on sale', () => {
  it('releases each version and announces its offering in the same row', async () => {
    const { commands, run } = world();

    valueOf(
      await run({
        mode: 'publish',
        rows: [row(2, { tiers: [{ from: 10, amount: 1200 }] })],
      }),
    );

    const [written] = commands.state.rows;
    expect(written?.specification).toMatchObject({
      lifecycleStatus: 'active',
      validFrom: AT,
      contentHash: await Effect.runPromise(
        contentHashOf(written?.specification ?? {}),
      ),
    });
    expect(written?.offering).toMatchObject({
      status: 'published',
      statusChangedAt: AT,
    });
    expect(commands.state.announced).toEqual([
      expect.objectContaining({
        name: 'catalog.published',
        data: expect.objectContaining({
          offeringId: written?.offering.id,
          vendorId: 'acme',
          code: 'product-001',
          amount: 1500,
          specificationVersion: 1,
          tiers: [{ from: 10, amount: 1200 }],
          publishedAt: AT.toISOString(),
        }),
      }),
    ]);
  });
});

describe('refusing rows', () => {
  it('reports each refused row with its code and goes on', async () => {
    const { commands, run } = world([
      stored('Taken', 'active'),
      stored('Designing', 'in-design'),
      stored('Gone', 'retired'),
    ]);

    const record = valueOf(
      await run({
        rows: [
          row(2, { name: 'Taken' }),
          row(3, { name: 'Designing' }),
          row(4, { name: 'Gone' }),
          row(5, { saleUnit: 'BOX' }),
          row(6, { name: 'Twice' }),
          row(7, { name: ' twice ' }),
        ],
      }),
    );

    expect(record).toMatchObject({
      status: 'partial',
      rowCount: 6,
      createdCount: 2,
      rejectedCount: 4,
      rejections: [
        { rowNumber: 2, code: 'importDuplicate', column: 'name' },
        { rowNumber: 3, code: 'importDuplicate', column: 'name' },
        { rowNumber: 5, code: 'importCellInvalid', column: 'unit' },
        { rowNumber: 7, code: 'importDuplicate', column: 'name' },
      ],
    });
    expect(
      commands.state.rows.map(({ specification }) => specification.name),
    ).toEqual(['Gone', 'Twice']);
  });
});

describe('rows the browser could not read (#786)', () => {
  it('counts each on the record as rejected, in sheet order, and writes nothing for it', async () => {
    const { commands, run } = world();

    const record = valueOf(
      await run({
        rows: [row(2), row(4)],
        unread: [
          { rowNumber: 3, code: 'importCellInvalid', column: 'unit' },
          { rowNumber: 5, code: 'importReferenceUnresolved', column: 'brand' },
        ],
      }),
    );

    expect(record).toMatchObject({
      status: 'partial',
      rowCount: 4,
      createdCount: 2,
      rejectedCount: 2,
      rejections: [
        { rowNumber: 3, code: 'importCellInvalid', column: 'unit' },
        { rowNumber: 5, code: 'importReferenceUnresolved', column: 'brand' },
      ],
    });
    expect(commands.state.rows).toHaveLength(2);
  });

  it('holds them to the cap with the rows read', async () => {
    const { run } = world();
    const exit = await run(
      {
        rows: [row(2)],
        unread: [{ rowNumber: 3, code: 'importCellInvalid', column: 'unit' }],
      },
      { maxRows: 1 },
    );
    expect(codeOf(exit)).toBe('importTooLarge');
  });
});

describe('two attempts at one sheet at once', () => {
  it('replays a row another attempt wrote after this one first looked', async () => {
    const { commands, run } = world([stored('Product 2', 'in-design')]);
    // As if a concurrent attempt committed row 2 — its product, which the
    // name check now sees, and its claim — just after this attempt's first
    // claim read.
    let reads = 0;
    (commands as { claimed: typeof commands.claimed }).claimed = () => {
      reads += 1;
      return reads === 1
        ? Effect.succeed(undefined)
        : Effect.succeed({
            outcome: 'replayed' as const,
            change: 'create' as const,
            specificationId: 's-raced',
            offeringId: 'o-raced',
          });
    };

    const record = valueOf(await run({ rows: [row(2)] }));

    expect(record).toMatchObject({ createdCount: 1, rejectedCount: 0 });
    expect(commands.state.rows).toHaveLength(0);
  });
});

describe('importing the same sheet again', () => {
  it('replays every row the key wrote and answers the first record', async () => {
    const { commands, run } = world();
    const rows = [row(2), row(3)];

    const first = valueOf(await run({ rows }));
    // The first attempt's products now exist, and are not duplicates of
    // themselves: the key's claim is read before the name check.
    const again = valueOf(await run({ rows, fileName: 'renamed.csv' }));

    expect(commands.state.rows).toHaveLength(2);
    expect(again).toBe(first);
    expect(again.fileName).toBe('catalog.csv');
  });

  it('resumes a run that stopped before its record was written', async () => {
    const { commands, run } = world();

    valueOf(await run({ rows: [row(2)] }));
    // As if the service fell over after row 2 and before the record.
    commands.state.records.clear();
    const resumed = valueOf(await run({ rows: [row(2), row(3)] }));

    expect(resumed.createdCount).toBe(2);
    expect(commands.state.rows).toHaveLength(2);
  });
});

describe('a row naming an offering by its SKU', () => {
  const spec = (
    lifecycleStatus: ProductSpecification['lifecycleStatus'] = 'active',
  ) =>
    Object.assign(new ProductSpecification('product-007', 'Taco Fisher'), {
      id: 's-7',
      lifecycleStatus,
      description: 'Nylon',
      brandId: 'b-1',
      categoryId: 'c-1',
      fitsDeviceModelIds: ['m-1', 'm-2'],
      media: [{ url: 'https://media.example.test/taco.png', alt: 'Taco' }],
    });
  const coded = (overrides: Partial<ProductOffering> = {}) =>
    Object.assign(new ProductOffering('Taco Fisher 8', 's-7'), {
      id: 'o-7',
      sku: 'TAC-8',
      revision: 3,
      ...overrides,
    });
  const priced = () =>
    Object.assign(new ProductOfferingPrice('o-7', 1000, 'GTQ'), {
      id: 'p-7',
      revision: 2,
    });
  const update = (overrides: Partial<ImportRow> = {}) =>
    row(2, {
      sku: 'TAC-8',
      name: 'Taco Fisher 8 mm',
      amount: 1250,
      quantityStep: 2,
      quantityMinimum: 2,
      tiers: [{ from: 10, amount: 1100 }],
      ...overrides,
    });

  it('changes a draft’s name, sale terms and price at the revisions read, and announces nothing', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded()],
      prices: [priced()],
    });

    const record = valueOf(await run({ rows: [update()] }));

    expect(record).toMatchObject({
      createdCount: 0,
      updatedCount: 1,
      rejectedCount: 0,
      status: 'completed',
    });
    const [written] = commands.state.updated;
    expect(written?.offering).toMatchObject({
      id: 'o-7',
      name: 'Taco Fisher 8 mm',
      quantityStep: 2,
      quantityMinimum: 2,
      revision: 3,
      status: 'draft',
    });
    expect(written?.price).toMatchObject({
      id: 'p-7',
      amount: 1250,
      tiers: [{ from: 10, amount: 1100 }],
      revision: 2,
    });
    expect(written?.priceIsNew).toBe(false);
    expect(commands.state.announced).toHaveLength(0);
  });

  it('republishes an offering on sale with its new price, whatever the sheet’s mode', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded({ status: 'published' })],
      prices: [priced()],
    });

    const record = valueOf(await run({ rows: [update({ tiers: [] })] }));

    expect(record.rejections).toBeUndefined();
    const [event] = commands.state.announced;
    expect(event?.name).toBe('catalog.published');
    expect(event?.data).toMatchObject({
      offeringId: 'o-7',
      sku: 'TAC-8',
      name: 'Taco Fisher 8 mm',
      amount: 1250,
      publishedAt: AT.toISOString(),
    });
    expect('tiers' in (event?.data ?? {})).toBe(false);
    expect(commands.state.updated[0]?.offering.statusChangedAt).toEqual(AT);
  });

  it('writes the first price of an offering that had none', async () => {
    const { commands, run } = world([spec()], { offerings: [coded()] });

    valueOf(await run({ rows: [update()] }));

    expect(commands.state.updated[0]).toMatchObject({
      priceIsNew: true,
      price: { offeringId: 'o-7', amount: 1250 },
    });
  });

  it('keeps what a cell left empty or repeated, whatever order the phones are in', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded()],
      prices: [priced()],
    });

    const record = valueOf(
      await run({
        rows: [
          update({
            description: 'Nylon',
            brandId: 'b-1',
            categoryId: 'c-1',
            fitsDeviceModelIds: ['m-2', 'm-1'],
            imageUrl: 'https://media.example.test/taco.png',
          }),
        ],
      }),
    );

    expect(record.updatedCount).toBe(1);
    expect(commands.state.updated).toHaveLength(1);
  });

  // A sheet of prices alone: every sale-term cell empty, read as its default.
  const priceOnly = (overrides: Partial<ImportRow> = {}) =>
    row(2, {
      sku: 'TAC-8',
      name: 'Taco Fisher 8 mm',
      amount: 1250,
      defaulted: ['unit', 'pricePer', 'step', 'minimum', 'tiers'],
      ...overrides,
    });

  it('keeps the unit, step, minimum, price basis and tiers a sheet of prices left empty', async () => {
    const { commands, run } = world([spec()], {
      offerings: [
        coded({ saleUnit: 'M', quantityStep: 500, quantityMinimum: 6000 }),
      ],
      prices: [
        Object.assign(priced(), {
          pricePer: 100,
          tiers: [{ from: 20_000, amount: 900 }],
        }),
      ],
    });

    const record = valueOf(await run({ rows: [priceOnly()] }));

    expect(record.rejections).toBeUndefined();
    const [written] = commands.state.updated;
    expect(written?.offering).toMatchObject({
      saleUnit: 'M',
      quantityStep: 500,
      quantityMinimum: 6000,
    });
    expect(written?.price).toMatchObject({
      amount: 1250,
      pricePer: 100,
      tiers: [{ from: 20_000, amount: 900 }],
    });
  });

  it('reads an empty price basis as the default for an offering that had no price', async () => {
    const { commands, run } = world([spec()], { offerings: [coded()] });

    valueOf(await run({ rows: [priceOnly()] }));

    expect(commands.state.updated[0]?.price).toMatchObject({ pricePer: 1 });
  });

  it('refuses a quantity read in the default unit for a product sold in another', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded({ saleUnit: 'M', quantityStep: 500 })],
      prices: [priced()],
    });

    const record = valueOf(
      await run({
        rows: [
          priceOnly({
            quantityStep: 2,
            quantityMinimum: 2,
            defaulted: ['unit', 'pricePer', 'tiers'],
          }),
        ],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'saleUnitFixed', column: 'unit' },
    ]);
    expect(commands.state.updated).toHaveLength(0);
  });

  it('refuses a step that leaves the kept minimum unsellable', async () => {
    const { run } = world([spec()], {
      offerings: [coded({ quantityStep: 1, quantityMinimum: 3 })],
      prices: [priced()],
    });

    const record = valueOf(
      await run({
        rows: [
          priceOnly({
            quantityStep: 2,
            // What the cell's default would be; the stored 3 is kept.
            quantityMinimum: 2,
            defaulted: ['unit', 'pricePer', 'minimum', 'tiers'],
          }),
        ],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'saleRuleInvalid', column: 'minimum' },
    ]);
  });

  it('refuses a price lowered under the tiers it keeps', async () => {
    const { run } = world([spec()], {
      offerings: [coded()],
      prices: [Object.assign(priced(), { tiers: [{ from: 10, amount: 900 }] })],
    });

    const record = valueOf(await run({ rows: [priceOnly({ amount: 800 })] }));

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'priceTiersInvalid', column: 'tiers' },
    ]);
  });

  it.each([
    ['unit', { saleUnit: 'M' }, 'saleUnitFixed'],
    ['description', { description: 'Plástico' }, 'importSpecificationChanged'],
    ['brand', { brandId: 'b-2' }, 'importSpecificationChanged'],
    ['category', { categoryId: 'c-2' }, 'importSpecificationChanged'],
    ['fits', { fitsDeviceModelIds: ['m-1'] }, 'importSpecificationChanged'],
    [
      'image',
      { imageUrl: 'https://media.example.test/other.png' },
      'importSpecificationChanged',
    ],
  ] as const)(
    'refuses a row whose %s differs from the product’s',
    async (column, overrides, code) => {
      const { commands, run } = world([spec()], {
        offerings: [coded()],
        prices: [priced()],
      });

      const record = valueOf(await run({ rows: [update(overrides)] }));

      expect(record.rejections).toEqual([{ rowNumber: 2, code, column }]);
      expect(commands.state.updated).toHaveLength(0);
    },
  );

  it.each([
    ['description', { description: 'Nylon' }],
    ['fits', { fitsDeviceModelIds: ['m-1'] }],
    ['image', { imageUrl: 'https://media.example.test/taco.png' }],
  ] as const)(
    'refuses a %s cell for an offering whose product is gone',
    async (column, overrides) => {
      const { run } = world([], { offerings: [coded()], prices: [priced()] });

      const record = valueOf(await run({ rows: [update(overrides)] }));

      expect(record.rejections).toEqual([
        { rowNumber: 2, code: 'importSpecificationChanged', column },
      ]);
    },
  );

  it('republishes a presentation from its base, and a kit with what it takes from each component', async () => {
    const base = Object.assign(new ProductOffering('Taco suelto', 's-7'), {
      id: 'o-base',
      status: 'published' as const,
    });
    const box = coded({
      status: 'published',
      stockOfferingId: 'o-base',
      stockFactor: 12,
    });
    const kit = Object.assign(new ProductOffering('Kit', 's-7'), {
      id: 'o-kit',
      sku: 'KIT-1',
      status: 'published' as const,
      kitComponents: [{ offeringId: 'o-base', quantity: 2 }],
      kitSize: 1,
    });
    const { commands, run } = world([spec()], {
      offerings: [base, box, kit],
      prices: [priced()],
    });

    valueOf(
      await run({ rows: [update(), row(3, { sku: 'KIT-1', name: 'Kit' })] }),
    );

    expect(commands.state.announced.map(event => event.data)).toEqual([
      expect.objectContaining({ stockOfferingId: 'o-base', stockFactor: 12 }),
      expect.objectContaining({
        kitComponents: [
          expect.objectContaining({ offeringId: 'o-base', stockQuantity: 2 }),
        ],
      }),
    ]);
  });

  it('republishes an offering on sale with the suggestions still on sale', async () => {
    const film = Object.assign(new ProductOffering('Vidrio', 's-7'), {
      id: 'o-film',
      status: 'published' as const,
    });
    const { commands, run } = world([spec()], {
      offerings: [
        coded({ status: 'published', suggestedOfferingIds: ['o-film'] }),
        film,
      ],
      prices: [priced()],
    });

    valueOf(await run({ rows: [update()] }));

    expect(commands.state.announced.map(event => event.data)).toEqual([
      expect.objectContaining({ suggestedOfferingIds: ['o-film'] }),
    ]);
  });

  it('replays a row another attempt updated after this one first looked', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded()],
      prices: [priced()],
    });
    (commands as { updateRow: typeof commands.updateRow }).updateRow = () =>
      Effect.succeed('changed' as const);
    let reads = 0;
    (commands as { claimed: typeof commands.claimed }).claimed = () => {
      reads += 1;
      return Effect.succeed(
        reads === 1
          ? undefined
          : {
              outcome: 'replayed' as const,
              change: 'update' as const,
              specificationId: 's-7',
              offeringId: 'o-7',
            },
      );
    };

    const record = valueOf(await run({ rows: [update()] }));

    expect(record).toMatchObject({ updatedCount: 1, rejectedCount: 0 });
  });

  it.each([
    [
      'its product is not released',
      [spec('in-design')],
      [coded({ status: 'published' })],
      'specificationNotActive',
    ],
    [
      'it draws on a base that is gone',
      [spec()],
      [
        coded({
          status: 'published',
          stockOfferingId: 'o-gone',
          stockFactor: 12,
        }),
      ],
      'stockSourceInvalid',
    ],
    [
      'it is a kit whose component is gone',
      [spec()],
      [
        coded({
          status: 'published',
          kitComponents: [{ offeringId: 'o-gone', quantity: 1 }],
          kitSize: 1,
        }),
      ],
      'kitInvalid',
    ],
  ] as const)(
    'refuses to republish an offering on sale when %s',
    async (_why, specifications, offerings, code) => {
      const { commands, run } = world([...specifications], {
        offerings: [...offerings],
        prices: [priced()],
      });

      const record = valueOf(await run({ rows: [update()] }));

      expect(record.rejections).toEqual([
        { rowNumber: 2, code, column: 'sku' },
      ]);
      expect(commands.state.announced).toHaveLength(0);
    },
  );

  it('refuses a row whose offering moved since it was read, and a SKU the sheet already used', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded()],
      prices: [priced()],
    });
    (commands as { updateRow: typeof commands.updateRow }).updateRow = () =>
      Effect.succeed('changed' as const);

    const record = valueOf(
      await run({
        rows: [update(), { ...update(), rowNumber: 3 }],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'staleRevision', column: 'sku' },
      { rowNumber: 3, code: 'importDuplicate', column: 'sku' },
    ]);
  });

  // Both sheets looked the code up and found it free; the store's index
  // decides which of the two creates it.
  it('refuses a new SKU another sheet created first, and keeps one this sheet created', async () => {
    const { commands, run } = world();
    (commands as { importRow: typeof commands.importRow }).importRow = () =>
      Effect.succeed('skuTaken' as const);
    // Row 2 was taken by another attempt at this very sheet, which claimed it
    // after this attempt's first read of the claim.
    let reads = 0;
    (commands as { claimed: typeof commands.claimed }).claimed = (_, key) =>
      Effect.sync(() =>
        key.endsWith(':2') && (reads += 1) > 1
          ? {
              outcome: 'replayed' as const,
              change: 'create' as const,
              specificationId: 's-1',
              offeringId: 'o-1',
            }
          : undefined,
      );

    const record = valueOf(
      await run({
        rows: [row(2, { sku: 'NEW-1' }), row(3, { sku: 'NEW-2' })],
      }),
    );

    expect(record.createdCount).toBe(1);
    expect(record.rejections).toEqual([
      { rowNumber: 3, code: 'importDuplicate', column: 'sku' },
    ]);
  });

  it('counts a replayed update as an update', async () => {
    const { commands, run } = world([spec()], {
      offerings: [coded()],
      prices: [priced()],
    });

    valueOf(await run({ rows: [update()] }));
    const replayed = valueOf(await run({ rows: [update()] }));

    expect(replayed).toMatchObject({ updatedCount: 1, createdCount: 0 });
    expect(commands.state.updated).toHaveLength(1);
  });

  it('creates a product with a SKU the catalog does not hold, and keeps it', async () => {
    const { commands, run } = world();

    const record = valueOf(await run({ rows: [row(2, { sku: 'NEW-1' })] }));

    expect(record).toMatchObject({ createdCount: 1, updatedCount: 0 });
    expect(commands.state.rows[0]?.offering.sku).toBe('NEW-1');
  });

  it('creates two products of one name when each has its own new SKU... unless the name is taken', async () => {
    const { run } = world();

    const record = valueOf(
      await run({
        rows: [
          row(2, { sku: 'A-1', name: 'Funda' }),
          row(3, { sku: 'A-2', name: 'Funda' }),
        ],
      }),
    );

    // The sheet itself does not refuse them; the catalog's own products by
    // name are what a create is checked against.
    expect(record).toMatchObject({ createdCount: 2, rejectedCount: 0 });
  });
});

describe('the variant, kit and suggestion columns (ADR 0084 §9)', () => {
  const product = (
    lifecycleStatus: ProductSpecification['lifecycleStatus'] = 'active',
  ) =>
    Object.assign(new ProductSpecification('PRD-F', 'Funda A15'), {
      id: 'sp-f',
      specKey: 'PRD-F',
      version: 1,
      lifecycleStatus,
    });
  const offering = (
    id: string,
    sku: string,
    overrides: Partial<ProductOffering> = {},
  ) =>
    Object.assign(new ProductOffering(sku, 'sp-other'), {
      id,
      sku,
      status: 'published' as const,
      revision: 1,
      ...overrides,
    });
  const black = () =>
    offering('o-f', 'FUN-NE', {
      specificationId: 'sp-f',
      variantValues: [{ axis: 'color' as const, value: 'negro' }],
    });
  const catalog = (extra: ProductOffering[] = []) => ({
    offerings: [
      black(),
      offering('o-v', 'VID'),
      offering('o-c', 'CAR'),
      offering('o-k', 'KIT-OLD', {
        kitComponents: [{ offeringId: 'o-v', quantity: 1 }],
        kitSize: 1,
      }),
      ...extra,
    ],
    prices: [],
  });
  const rejections = async (
    rows: ImportRow[],
    mode: 'draft' | 'publish' = 'draft',
    specifications = [product()],
  ) => {
    const { run } = world(specifications, catalog());
    return valueOf(await run({ rows, mode })).rejections;
  };

  it('creates a variant on its product’s specification, claiming its combination', async () => {
    const { commands, run } = world([product()], catalog());

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            sku: 'FUN-AZ',
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: ' azul ' }],
          }),
        ],
      }),
    );

    expect(record).toMatchObject({ createdCount: 1, rejectedCount: 0 });
    const [written] = commands.state.rows;
    expect(written).toMatchObject({
      pinned: true,
      variantKey: 'color=azul',
      specification: { id: 'sp-f' },
      offering: {
        specificationId: 'sp-f',
        variantValues: [{ axis: 'color', value: 'azul' }],
      },
    });
  });

  it('claims a new product’s first variant without reading siblings, and refuses a second taking it', async () => {
    const { commands, run } = world([product()], catalog());

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            sku: 'NEW-1',
            variantValues: [{ axis: 'size', value: 'M' }],
          }),
          row(3, {
            sku: 'FUN-RO',
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'rojo' }],
          }),
          row(4, {
            sku: 'FUN-RO2',
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'rojo' }],
          }),
        ],
      }),
    );

    expect(commands.state.rows[0]).toMatchObject({ variantKey: 'size=m' });
    expect(commands.state.rows[0]).not.toHaveProperty('pinned');
    expect(record.rejections).toEqual([
      { rowNumber: 4, code: 'variantInvalid', column: 'color' },
    ]);
  });

  it.each([
    [
      'a variant of a SKU nobody holds',
      row(2, {
        variantOf: 'NONE',
        variantValues: [{ axis: 'color', value: 'x' }],
      }),
      { code: 'importReferenceUnresolved', column: 'variantOf' },
    ],
    [
      'a variant stating merchandising of its own',
      row(2, {
        variantOf: 'FUN-NE',
        variantValues: [{ axis: 'color', value: 'x' }],
        description: 'Mine',
      }),
      { code: 'importSpecificationChanged', column: 'description' },
    ],
    ...(
      [
        ['brand', { brandId: 'b-1' }],
        ['category', { categoryId: 'c-1' }],
        ['fits', { fitsDeviceModelIds: ['m-1'] }],
        ['image', { imageUrl: 'https://media.example.test/f.png' }],
      ] as const
    ).map(
      ([column, cell]) =>
        [
          `a variant stating its own ${column}`,
          row(2, {
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'x' }],
            ...cell,
          }),
          { code: 'importSpecificationChanged', column },
        ] as const,
    ),
    [
      'a variant taking a combination its product has',
      row(2, {
        variantOf: 'FUN-NE',
        variantValues: [{ axis: 'color', value: 'NEGRO' }],
      }),
      { code: 'variantInvalid', column: 'color' },
    ],
    [
      'a kit naming a SKU nobody holds',
      row(2, { kit: [{ sku: 'NONE', quantity: 1 }] }),
      { code: 'importReferenceUnresolved', column: 'kit' },
    ],
    [
      'a kit holding another kit',
      row(2, { kit: [{ sku: 'KIT-OLD', quantity: 1 }] }),
      { code: 'kitInvalid', column: 'kit' },
    ],
    [
      'a kit that is also a variant',
      row(2, {
        variantValues: [{ axis: 'color', value: 'x' }],
        kit: [{ sku: 'VID', quantity: 1 }],
      }),
      { code: 'kitInvalid', column: 'kit' },
    ],
    [
      'a suggestion naming a SKU nobody holds',
      row(2, { suggests: ['NONE'] }),
      { code: 'importReferenceUnresolved', column: 'suggests' },
    ],
  ] as const)('refuses %s', async (_, refused, problem) => {
    expect(await rejections([refused])).toEqual([{ rowNumber: 2, ...problem }]);
  });

  it('refuses a variant of a product whose specification is gone', async () => {
    expect(
      await rejections(
        [
          row(2, {
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'x' }],
          }),
        ],
        'draft',
        [],
      ),
    ).toEqual([
      { rowNumber: 2, code: 'importReferenceUnresolved', column: 'variantOf' },
    ]);
  });

  it('pins the series’ active version when the base still pins a retired one, or its latest when drafting', async () => {
    const retired = Object.assign(product('retired'), { id: 'sp-f' });
    const active = Object.assign(product('active'), {
      id: 'sp-f2',
      version: 2,
    });
    const drafting = Object.assign(product('in-design'), {
      id: 'sp-f3',
      version: 3,
    });
    const published = world([retired, active, drafting], catalog());
    const drafted = world([retired, drafting], catalog());
    const variant = row(2, {
      variantOf: 'FUN-NE',
      variantValues: [{ axis: 'color', value: 'gris' }],
    });

    valueOf(await published.run({ rows: [variant], mode: 'publish' }));
    valueOf(await drafted.run({ rows: [variant] }));

    expect(published.commands.state.rows[0]?.offering.specificationId).toBe(
      'sp-f2',
    );
    expect(drafted.commands.state.rows[0]?.offering.specificationId).toBe(
      'sp-f3',
    );
  });

  it('refuses to put on sale a variant of a product still in design', async () => {
    expect(
      await rejections(
        [
          row(2, {
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'x' }],
          }),
        ],
        'publish',
        [product('in-design')],
      ),
    ).toEqual([
      { rowNumber: 2, code: 'specificationNotActive', column: 'variantOf' },
    ]);
  });

  it('publishes a kit with what it takes from each component, and the suggestions on sale', async () => {
    const { commands, run } = world([product()], catalog());

    valueOf(
      await run({
        mode: 'publish',
        rows: [
          row(2, {
            sku: 'KIT-NEW',
            kit: [
              { sku: 'VID', quantity: 2 },
              { sku: 'CAR', quantity: 1 },
            ],
            suggests: ['VID'],
          }),
          row(3, {
            sku: 'FUN-VE',
            variantOf: 'FUN-NE',
            variantValues: [{ axis: 'color', value: 'verde' }],
          }),
        ],
      }),
    );

    expect(commands.state.announced.map(event => event.data)).toEqual([
      expect.objectContaining({
        kitComponents: [
          expect.objectContaining({ offeringId: 'o-v', stockQuantity: 2 }),
          expect.objectContaining({ offeringId: 'o-c', stockQuantity: 1 }),
        ],
        suggestedOfferingIds: ['o-v'],
      }),
      expect.objectContaining({ specificationId: 'sp-f' }),
    ]);
    expect(commands.state.rows[0]?.offering.kitSize).toBe(2);
  });

  it('refuses to put on sale a kit holding a component off sale', async () => {
    const { run } = world(
      [product()],
      catalog([offering('o-d', 'DRAFTY', { status: 'draft' })]),
    );

    const record = valueOf(
      await run({
        mode: 'publish',
        rows: [row(2, { kit: [{ sku: 'DRAFTY', quantity: 1 }] })],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'kitInvalid', column: 'kit' },
    ]);
  });

  it('names an earlier row of the same sheet by its SKU', async () => {
    const { commands, run } = world([product()], catalog());

    valueOf(
      await run({
        rows: [
          row(2, { sku: 'NEW-A' }),
          row(3, {
            sku: 'NEW-K',
            kit: [{ sku: 'NEW-A', quantity: 2 }],
            suggests: ['NEW-A'],
          }),
        ],
      }),
    );

    const [first, kit] = commands.state.rows;
    expect(kit?.offering.kitComponents).toEqual([
      { offeringId: String(first?.offering.id), quantity: 2 },
    ]);
    expect(kit?.offering.suggestedOfferingIds).toEqual([
      String(first?.offering.id),
    ]);
  });

  describe('on a row updating an offering by its SKU', () => {
    const film = () =>
      offering('o-v', 'VID', { status: 'draft', specificationId: 'sp-v' });
    const filmSpec = () =>
      Object.assign(new ProductSpecification('PRD-V', 'Vidrio'), {
        id: 'sp-v',
        specKey: 'PRD-V',
        lifecycleStatus: 'active' as const,
      });
    const updating = (overrides: Partial<ImportRow>) =>
      row(2, { sku: 'VID', name: 'Vidrio', ...overrides });
    const updateWorld = () =>
      world([product(), filmSpec()], {
        offerings: [black(), film(), offering('o-c', 'CAR')],
        prices: [],
      });

    it('sets a kit and suggestions, and keeps what the row leaves empty', async () => {
      const { commands, run } = updateWorld();

      valueOf(
        await run({
          rows: [
            updating({ kit: [{ sku: 'CAR', quantity: 2 }], suggests: ['CAR'] }),
          ],
        }),
      );

      expect(commands.state.updated[0]?.offering).toMatchObject({
        kitComponents: [{ offeringId: 'o-c', quantity: 2 }],
        kitSize: 1,
        suggestedOfferingIds: ['o-c'],
      });
    });

    it('accepts variant cells stating what the offering is', async () => {
      const { commands, run } = world([product()], {
        offerings: [black()],
        prices: [],
      });

      const record = valueOf(
        await run({
          rows: [
            row(2, {
              sku: 'FUN-NE',
              name: 'Funda negra',
              variantOf: 'FUN-NE',
              variantValues: [{ axis: 'color', value: 'Negro' }],
            }),
          ],
        }),
      );

      expect(record.rejections).toBeUndefined();
      expect(commands.state.updated).toHaveLength(1);
    });

    it.each([
      [
        'a variant of another product',
        updating({
          variantOf: 'FUN-NE',
          variantValues: [{ axis: 'color', value: 'x' }],
        }),
        { code: 'importSpecificationChanged', column: 'variantOf' },
      ],
      [
        'a variant of a SKU nobody holds',
        updating({
          variantOf: 'NONE',
          variantValues: [{ axis: 'color', value: 'x' }],
        }),
        { code: 'importReferenceUnresolved', column: 'variantOf' },
      ],
      [
        'values the offering does not take',
        updating({ variantValues: [{ axis: 'size', value: 'M' }] }),
        { code: 'importSpecificationChanged', column: 'size' },
      ],
      [
        'a kit naming a SKU nobody holds',
        updating({ kit: [{ sku: 'NONE', quantity: 1 }] }),
        { code: 'importReferenceUnresolved', column: 'kit' },
      ],
      [
        'a product suggesting itself',
        updating({ suggests: ['VID'] }),
        { code: 'suggestionsInvalid', column: 'suggests' },
      ],
    ] as const)('refuses %s', async (_, refused, problem) => {
      const { run } = updateWorld();

      expect(valueOf(await run({ rows: [refused] })).rejections).toEqual([
        { rowNumber: 2, ...problem },
      ]);
    });
  });
});

describe('the characteristic columns (ADR 0084 §9)', () => {
  const plain = (rows: readonly object[] | undefined) =>
    rows?.map(row =>
      Object.fromEntries(
        [
          'code',
          'label',
          'valueType',
          'termId',
          'choices',
          'unit',
          'required',
          'value',
        ]
          .map(key => [key, (row as Record<string, unknown>)[key]])
          .filter(([, value]) => value !== undefined),
      ),
    );
  const thread = {
    code: 'threadDesignation',
    value: 'm8',
    label: 'Rosca',
    valueType: 'enum' as const,
    termId: 'term-thread',
    choices: 'M6, M8',
  };
  const declared = (required = false) =>
    Object.assign(new ProductSpecification('PRD-T', 'Tornillo'), {
      id: 'sp-t',
      specKey: 'PRD-T',
      version: 1,
      lifecycleStatus: 'active' as const,
      characteristics: [
        {
          code: 'threadDesignation',
          label: 'Rosca',
          valueType: 'enum' as const,
          choices: 'M6, M8',
          required,
        },
        { code: 'length', label: 'Largo', valueType: 'number' as const },
      ],
    });
  const base = (overrides: Partial<ProductOffering> = {}) =>
    Object.assign(new ProductOffering('Tornillo M6', 'sp-t'), {
      id: 'o-t',
      sku: 'TOR-6',
      revision: 1,
      variantValues: [{ axis: 'size' as const, value: 'corto' }],
      characteristicValues: [
        { code: 'threadDesignation', value: 'M6' },
        { code: 'length', value: '25' },
      ],
      ...overrides,
    });

  it('declares a new product’s characteristics from its cells and states their values', async () => {
    const { commands, run } = world();

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            characteristics: [
              thread,
              {
                code: 'acabado',
                value: ' zincado ',
                label: 'acabado',
                valueType: 'string',
              },
            ],
          }),
          row(3, { characteristics: [] }),
        ],
      }),
    );

    expect(record).toMatchObject({ createdCount: 2, rejectedCount: 0 });
    const [first, second] = commands.state.rows;
    expect(plain(first?.specification.characteristics)).toEqual([
      {
        code: 'threadDesignation',
        label: 'Rosca',
        valueType: 'enum',
        termId: 'term-thread',
        choices: 'M6, M8',
      },
      { code: 'acabado', label: 'acabado', valueType: 'string' },
    ]);
    expect(plain(first?.offering.characteristicValues)).toEqual([
      { code: 'threadDesignation', value: 'M8' },
      { code: 'acabado', value: 'zincado' },
    ]);
    expect(second?.specification.characteristics).toBeUndefined();
    expect(second?.offering.characteristicValues).toBeUndefined();
  });

  it('refuses a row whose characteristics or values a save would refuse', async () => {
    const { run } = world();

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            characteristics: [
              { ...thread, choices: undefined, valueType: 'enum' },
            ],
          }),
          row(3, {
            characteristics: [
              {
                code: 'length',
                value: 'largo',
                label: 'Largo',
                valueType: 'number',
              },
            ],
          }),
        ],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'characteristicsInvalid', column: 'name' },
      { rowNumber: 3, code: 'characteristicValuesInvalid', column: 'name' },
    ]);
  });

  it('states a variant’s values against the version it joins, refusing a code it does not declare', async () => {
    const { commands, run } = world([declared()], { offerings: [base()] });

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            sku: 'TOR-8',
            variantOf: 'TOR-6',
            variantValues: [{ axis: 'size', value: 'largo' }],
            characteristics: [{ ...thread, code: 'threadDesignation' }],
          }),
          row(3, {
            sku: 'TOR-10',
            variantOf: 'TOR-6',
            variantValues: [{ axis: 'size', value: 'extra' }],
            characteristics: [
              {
                code: 'gauge',
                value: '12',
                label: 'gauge',
                valueType: 'string',
              },
            ],
          }),
        ],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 3, code: 'characteristicValuesInvalid', column: 'name' },
    ]);
    const [written] = commands.state.rows;
    expect(plain(written?.offering.characteristicValues)).toEqual([
      { code: 'threadDesignation', value: 'M8' },
    ]);
  });

  it('refuses to put on sale a product missing a required characteristic', async () => {
    const { run } = world(
      [
        Object.assign(declared(true), {
          characteristics: [
            {
              code: 'threadDesignation',
              label: 'Rosca',
              valueType: 'enum' as const,
              choices: 'M6, M8',
              required: true,
            },
          ],
        }),
      ],
      {
        offerings: [base({ characteristicValues: undefined })],
      },
    );

    const record = valueOf(
      await run({
        mode: 'publish',
        rows: [
          row(2, {
            sku: 'TOR-8',
            variantOf: 'TOR-6',
            variantValues: [{ axis: 'size', value: 'largo' }],
          }),
        ],
      }),
    );

    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'characteristicsIncomplete', column: 'name' },
    ]);
  });

  it('updates the values a row states and keeps the rest, refusing one the version does not allow', async () => {
    const { commands, run } = world([declared()], {
      offerings: [base({ variantValues: undefined })],
    });

    const record = valueOf(
      await run({
        rows: [
          row(2, {
            sku: 'TOR-6',
            name: 'Tornillo M6',
            characteristics: [
              {
                code: 'length',
                value: '30',
                label: 'Largo',
                valueType: 'number',
              },
            ],
          }),
        ],
      }),
    );
    expect(record).toMatchObject({ updatedCount: 1, rejectedCount: 0 });
    const [written] = commands.state.updated;
    expect(plain(written?.offering.characteristicValues)).toEqual([
      { code: 'threadDesignation', value: 'M6' },
      { code: 'length', value: '30' },
    ]);

    const refused = world([declared()], {
      offerings: [
        base({ variantValues: undefined, characteristicValues: undefined }),
      ],
    });
    const second = valueOf(
      await refused.run({
        rows: [
          row(2, {
            sku: 'TOR-6',
            name: 'Tornillo M6',
            characteristics: [{ ...thread, value: 'M12' }],
          }),
        ],
      }),
    );
    expect(second.rejections).toEqual([
      { rowNumber: 2, code: 'characteristicValuesInvalid', column: 'name' },
    ]);
  });

  it('refuses a variant stating a value its version, declaring none, does not know', async () => {
    const bare = Object.assign(declared(), { characteristics: undefined });
    const { run } = world([bare], { offerings: [base()] });
    const record = valueOf(
      await run({
        rows: [
          row(2, {
            sku: 'TOR-8',
            variantOf: 'TOR-6',
            variantValues: [{ axis: 'size', value: 'largo' }],
            characteristics: [thread],
          }),
        ],
      }),
    );
    expect(record.rejections).toEqual([
      { rowNumber: 2, code: 'characteristicValuesInvalid', column: 'name' },
    ]);
  });

  it('clears an update’s values when the version declares none and nothing is stated', async () => {
    const bare = Object.assign(declared(), { characteristics: undefined });
    const { commands, run } = world([bare], {
      offerings: [
        base({ variantValues: undefined, characteristicValues: undefined }),
      ],
    });
    valueOf(
      await run({
        rows: [
          row(2, { sku: 'TOR-6', name: 'Tornillo M6', characteristics: [] }),
        ],
      }),
    );
    const [written] = commands.state.updated;
    expect(written?.offering.characteristicValues).toBeUndefined();
  });
});
