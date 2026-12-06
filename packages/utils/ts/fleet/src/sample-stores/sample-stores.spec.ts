import { describe, expect, it } from 'vitest';

import {
  HARDWARE_STORE,
  PHONE_ACCESSORIES_STORE,
  sampleMediaPath,
  sampleSkuOf,
  SEEDED_VENDORS,
  SHOEMAKING_SUPPLIES_STORE,
} from '../seeded-vendors.js';
import {
  SAMPLE_BRAND_IDS,
  SAMPLE_BRANDS,
  SAMPLE_CATEGORIES,
  SAMPLE_CATEGORY_IDS,
  SAMPLE_TERMS,
  sampleCategory,
  sampleTermId,
} from './catalog-reference.js';
import {
  sampleCharacteristicRows,
  sampleCharacteristicValues,
} from './characteristics.js';
import { product } from './product.js';

const everyProduct = SEEDED_VENDORS.flatMap(vendor =>
  vendor.products.map(item => ({ vendor, item })),
);

/** Scale-0 units count whole pieces; the rest are thousandths. */
const WHOLE: Record<string, number> = {
  UN: 1,
  PAR: 1,
  M: 1000,
  YD: 1000,
  LB: 1000,
  L: 1000,
};

describe('the sample stores', () => {
  it('are three, one per vertical, each a flagged sample', () => {
    expect(SEEDED_VENDORS.map(vendor => vendor.vertical)).toEqual([
      'hardware',
      'phone-accessories',
      'shoemaking-supplies',
    ]);
    expect(SEEDED_VENDORS.every(vendor => vendor.sampleStore)).toBe(true);
    expect(
      new Set(SEEDED_VENDORS.map(vendor => vendor.fiscal.taxRegime)).size,
    ).toBe(3);
  });

  it('give every store its own id prefix, organization, slug and NIT', () => {
    // One published catalog keyed by offering id: a shared prefix would make
    // two stores' publications overwrite each other.
    for (const read of [
      (vendor: (typeof SEEDED_VENDORS)[number]) => vendor.idPrefix,
      vendor => vendor.organizationId,
      vendor => vendor.slug,
      vendor => vendor.fiscal.taxId,
    ] satisfies ((vendor: (typeof SEEDED_VENDORS)[number]) => string)[]) {
      const values = SEEDED_VENDORS.map(read);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  it('name only brands and categories the vocabulary declares', () => {
    for (const { item } of everyProduct) {
      expect(SAMPLE_BRAND_IDS[item.brand]).toBeDefined();
      expect(SAMPLE_CATEGORY_IDS[item.category]).toBeDefined();
      expect(sampleCategory(item.category).retired).toBeUndefined();
    }
  });

  it('give every product a SKU a label prints, unique within its store', () => {
    for (const vendor of SEEDED_VENDORS) {
      const skus = vendor.products.map(sampleSkuOf);
      expect(new Set(skus).size).toBe(skus.length);
      for (const sku of skus) expect(sku).toMatch(/^[A-Z0-9._/-]{1,40}$/);
    }
    expect(sampleSkuOf({ key: 'taco-fisher' })).toBe('TACO-FISHER');
  });

  it('keep keys and names unique within a store', () => {
    for (const vendor of SEEDED_VENDORS) {
      for (const read of [
        (item: (typeof vendor.products)[number]) => item.key,
        item => item.name,
      ] satisfies ((item: (typeof vendor.products)[number]) => string)[]) {
        const values = vendor.products.map(read);
        expect(new Set(values).size).toBe(values.length);
      }
    }
  });

  it('state a sellable rule and a positive price on every product', () => {
    for (const { item } of everyProduct) {
      expect(Number.isInteger(item.step) && item.step > 0).toBe(true);
      expect(item.minimum % item.step).toBe(0);
      expect(Number.isInteger(item.amount) && item.amount > 0).toBe(true);
      expect(WHOLE[item.unit]).toBeDefined();
      if (typeof item.stock === 'number') {
        expect(item.stock).toBeGreaterThan(0);
      }
    }
  });

  it('give each store a published, stocked offering sold by the piece', () => {
    // What a journey buying from a store needs (fleet-e2e `sellable`).
    for (const vendor of SEEDED_VENDORS) {
      expect(
        vendor.products.some(
          item =>
            item.status === 'published' &&
            item.unit === 'UN' &&
            item.pricePer === 1 &&
            typeof item.stock === 'number',
        ),
      ).toBe(true);
    }
  });

  it('show every status and both empty stock paths in every store', () => {
    for (const vendor of SEEDED_VENDORS) {
      const statuses = new Set(vendor.products.map(item => item.status));
      expect([...statuses].sort()).toEqual([
        'draft',
        'pending-review',
        'published',
        'unpublished',
      ]);
      const stocks = vendor.products.map(item => item.stock);
      expect(stocks).toContain('sold-out');
      expect(stocks).toContain('none');
    }
  });

  it('sell hardware by the metre and per hundred, and leather by the yard', () => {
    const published = (vendor: (typeof SEEDED_VENDORS)[number]) =>
      vendor.products.filter(
        item => item.status === 'published' && typeof item.stock === 'number',
      );
    expect(published(HARDWARE_STORE).some(item => item.unit === 'M')).toBe(
      true,
    );
    expect(published(HARDWARE_STORE).some(item => item.pricePer === 100)).toBe(
      true,
    );
    expect(
      published(SHOEMAKING_SUPPLIES_STORE).some(item => item.unit === 'YD'),
    ).toBe(true);
  });

  it('sell each presentation by the piece from a base in its own store, one level deep', () => {
    const presentations = everyProduct.filter(
      ({ item }) => item.drawsOn !== undefined,
    );
    expect(presentations.length).toBeGreaterThan(0);
    for (const { vendor, item } of presentations) {
      const base = vendor.products.find(one => one.key === item.drawsOn?.key);
      expect(base, `${item.key} draws on a product of its store`).toBeDefined();
      expect(base?.drawsOn).toBeUndefined();
      expect(item.unit).toBe('UN');
      expect(item.stock).toBe('none');
      expect(Number.isSafeInteger(item.drawsOn?.factor)).toBe(true);
      expect(item.drawsOn?.factor).toBeGreaterThan(0);
    }
  });

  it('suggest at most four other published products of their own store', () => {
    const suggesting = everyProduct.filter(
      ({ item }) => item.suggests !== undefined,
    );
    expect(
      new Set(suggesting.map(({ vendor }) => vendor.slug)).size,
    ).toBeGreaterThanOrEqual(3);
    for (const { vendor, item } of suggesting) {
      const keys = item.suggests ?? [];
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.length).toBeLessThanOrEqual(4);
      expect(new Set(keys).size).toBe(keys.length);
      expect(item.status).toBe('published');
      for (const key of keys) {
        expect(key).not.toBe(item.key);
        const held = vendor.products.find(one => one.key === key);
        expect(
          held,
          `${item.key} suggests a product of its store`,
        ).toBeDefined();
        expect(held?.status).toBe('published');
      }
    }
  });

  it('sell each kit by the piece from published products of its own store, one level deep', () => {
    const kits = everyProduct.filter(({ item }) => item.kit !== undefined);
    expect(kits.length).toBeGreaterThanOrEqual(2);
    for (const { vendor, item } of kits) {
      expect(item.unit).toBe('UN');
      expect(item.stock).toBe('none');
      expect(item.status).toBe('published');
      for (const component of item.kit ?? []) {
        const held = vendor.products.find(one => one.key === component.key);
        expect(held, `${item.key} holds a product of its store`).toBeDefined();
        expect(held?.kit).toBeUndefined();
        expect(held?.unit).toBe('UN');
        expect(held?.status).toBe('published');
        expect(Number.isSafeInteger(component.quantity)).toBe(true);
        expect(component.quantity).toBeGreaterThan(0);
      }
    }
  });

  it('fit every phone accessory to at least one seeded model', () => {
    for (const item of PHONE_ACCESSORIES_STORE.products) {
      expect(item.fits?.length).toBeGreaterThan(0);
      for (const id of item.fits ?? []) {
        expect(id).toMatch(/^device-model-(?:[1-9]|1[0-3])$/);
      }
    }
  });

  it('serve every picture from the platform, never a third party', () => {
    expect(sampleMediaPath(HARDWARE_STORE, { key: 'martillo-16' })).toBe(
      '/samples/ferreteria-el-martillo/martillo-16.svg',
    );
  });

  it('defaults a product to one piece priced for one', () => {
    expect(
      product({
        key: 'k',
        name: 'n',
        description: 'd',
        brand: 'cobrelux',
        category: 'cables',
        art: 'cable',
        amount: 1,
        status: 'draft',
        stock: 'none',
      }),
    ).toMatchObject({ unit: 'UN', step: 1, minimum: 1, pricePer: 1 });
  });
});

describe('the sample vocabulary', () => {
  it('numbers brands and categories by position', () => {
    expect(SAMPLE_BRAND_IDS['cobrelux']).toBe('product-brand-1');
    expect(SAMPLE_CATEGORY_IDS['hardware']).toBe('product-category-1');
    expect(Object.keys(SAMPLE_BRAND_IDS)).toHaveLength(SAMPLE_BRANDS.length);
  });

  it('roots every category in an active one, at most five deep', () => {
    for (const [key, category] of SAMPLE_CATEGORIES) {
      let depth = 1;
      let parent = category.parent;
      while (parent !== undefined) {
        const above = sampleCategory(parent);
        if (category.retired === undefined) {
          expect(above.retired, `${key} under ${parent}`).toBeUndefined();
        }
        parent = above.parent;
        depth += 1;
      }
      expect(depth).toBeLessThanOrEqual(5);
    }
  });

  it('refuses a category key nobody declared', () => {
    expect(() => sampleCategory('nothing')).toThrow(/nothing/);
  });
});

describe('the sample dictionary (ADR 0014)', () => {
  it('names each term after a property, with values only on an enum and a unit only on a number', () => {
    for (const term of SAMPLE_TERMS) {
      expect(term.code).toMatch(/^[a-z][a-zA-Z0-9]*$/);
      expect((term.values ?? []).length > 0).toBe(term.valueType === 'enum');
      if (term.unit !== undefined) expect(term.valueType).toBe('number');
      for (const key of term.appliesTo ?? [])
        expect(sampleCategory(key)).toBeDefined();
    }
    expect(sampleTermId('length')).toBe('term-length');
    expect(() => sampleTermId('size')).toThrow(/No sample term/);
  });

  it('derives a product’s rows from what its rows state, term-backed or its own', () => {
    expect(sampleCharacteristicRows(['cable-thhn-12'])).toEqual([
      {
        code: 'material',
        label: 'Material',
        valueType: 'enum',
        termId: 'term-material',
        choices: 'Acero, Acero inoxidable, Galvanizado, Latón, PVC, Cobre',
      },
      { code: 'gauge', label: 'Calibre', valueType: 'string' },
    ]);
    expect(
      sampleCharacteristicRows(['bateria-10000', 'cargador-usb-c-20w']),
    ).toEqual([
      expect.objectContaining({ code: 'connectorType' }),
      {
        code: 'capacity',
        label: 'Capacidad',
        valueType: 'number',
        unit: 'mAh',
      },
      expect.objectContaining({ code: 'power', termId: 'term-power' }),
    ]);
    expect(sampleCharacteristicRows(['cargador-usb-c-20w'])[0]).toMatchObject({
      required: true,
    });
    expect(sampleCharacteristicRows(['no-such-product'])).toEqual([]);
    expect(
      sampleCharacteristicRows(['x'], {
        x: [
          {
            code: 'own',
            value: 'v',
            required: true,
            own: { label: 'Own', valueType: 'string' },
          },
        ],
      }),
    ).toEqual([
      { code: 'own', label: 'Own', valueType: 'string', required: true },
    ]);
    expect(() =>
      sampleCharacteristicRows(['x'], { x: [{ code: 'loose', value: 'v' }] }),
    ).toThrow(/declares no label/);
    expect(sampleCharacteristicValues('vidrio-a15')).toEqual([
      { code: 'thickness', value: '0.33' },
    ]);
    expect(sampleCharacteristicValues('no-such-product')).toEqual([]);
  });
});
