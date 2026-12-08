'use client';

import { type EntityRepositoryTag, loadUCFactory } from '@entifix/business';
import type { FilterGroup } from '@entifix/core';
import { descendantsOf, hierarchyOf } from '@entifix/core';
import {
  type EntityCrudRelated,
  makeEntityCrud,
  useLocaleHref,
} from '@entifix/next-shell';
import {
  ButtonLink,
  EntityTableToolbar,
  useTranslateKey,
} from '@entifix/react-controls';
import { entityQueryScope, useDataLoading } from '@entifix/react-integration';
import {
  DeviceModel,
  DictionaryTerm,
  ProductBrand,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import {
  CatalogImport,
  ProductOffering,
  ProductOfferingPrice,
  ProductSpecification,
} from '@r10c/business-ts-product-configuration-management';
import type { ReactNode } from 'react';

import {
  CATALOG_IMPORT_LIST_SURFACE,
  DEVICE_MODEL_SURFACE,
  DICTIONARY_TERM_SURFACE,
  PRODUCT_BRAND_SURFACE,
  PRODUCT_CATEGORY_SURFACE,
  PRODUCT_OFFERING_PRICE_SURFACE,
  PRODUCT_OFFERING_SURFACE,
  PRODUCT_SURFACE,
} from '../catalog-surfaces';
import {
  CATALOG_IMPORT_SURFACE,
  PRODUCT_SETUP_SURFACE,
  type WizardSurface,
} from '../wizard-surfaces';
import {
  CHARACTERISTIC_VALUES_FORM,
  CharacteristicValuesForm,
} from './characteristic-values-form';
import {
  CHARACTERISTICS_FORM,
  CharacteristicsForm,
} from './characteristics-form';
import type { MarketplaceAdminAdapters } from './client-types';
import { KIT_FORM, KitForm } from './kit-form';
import { useMarketplaceAdminAdapters } from './marketplace-admin-context';
import { offeringHoldCrud } from './moderation-crud';
import {
  OFFERING_RELATED_COLUMNS,
  OfferingImagesRegion,
  OfferingVariantsRegion,
} from './offering-regions';
import { PRICE_TIERS_FORM, PriceTiersForm } from './price-tiers-form';
import { SALE_UNIT_FORM, SaleUnitForm } from './sale-unit-form';
import { STOCK_SOURCE_FORM, StockSourceForm } from './stock-source-form';
import { SUGGESTIONS_FORM, SuggestionsForm } from './suggestions-form';
import { VARIANT_FORM, VariantForm } from './variant-form';

/**
 * The catalog's five CRUD surfaces, declared rather than written.
 *
 * Each of these used to be ~10 files and ~300 lines whose only variable was the
 * class name: a table organism and a form organism with a `.types.ts` each, a
 * list client page, a single-view client page. `makeEntityCrud` derives all of
 * it from the entity's own accessor metadata; what stays here is the six facts
 * metadata cannot know — the route, the catalog key, which adapter answers for
 * the record, what the form hides, and where a picker looks.
 *
 * The pickers point at a **different service** than the record they hang off.
 * `ProductSpecification` is tenant-plane and comes from marketplace-admin-service
 * through `productRest`; `ProductBrand` and `ProductCategory` are the
 * platform-plane vocabulary in `catalog-reference`, so they come from
 * marketplace-service through `productBrandRest`/`productCategoryRest`
 * (ADR 0022). Resolving an id therefore goes through the owning domain's own
 * read path, which is the only legal way across a store boundary — never a join.
 */
export const productBrandCrud = makeEntityCrud(ProductBrand, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: PRODUCT_BRAND_SURFACE.basePath,
  catalogKey: PRODUCT_BRAND_SURFACE.entityKey,
  repository: 'productBrandRest',
  write: 'productBrandWriter',
  // `code` is the seed's vocabulary, not the operator's to type. Hiding it keeps
  // it out of the form without keeping it out of the draft, so an update
  // carries it back.
  hiddenFields: ['id', 'code'],
  metadata: 'referenceMetadata',
  useCases: 'productBrandUseCases',
});

/** The phones a product can fit — operator vocabulary, like a brand. */
export const deviceModelCrud = makeEntityCrud(DeviceModel, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: DEVICE_MODEL_SURFACE.basePath,
  catalogKey: DEVICE_MODEL_SURFACE.entityKey,
  repository: 'deviceModelRest',
  write: 'deviceModelWriter',
  hiddenFields: ['id', 'code'],
  metadata: 'referenceMetadata',
  useCases: 'deviceModelUseCases',
});

/**
 * The characteristic dictionary (ADR 0014): operator vocabulary, like a
 * brand. `appliesToCategories` is a list of category references edited by
 * name, so the designer's picker offers a term to the products it describes.
 */
export const dictionaryTermCrud = makeEntityCrud(DictionaryTerm, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: DICTIONARY_TERM_SURFACE.basePath,
  catalogKey: DICTIONARY_TERM_SURFACE.entityKey,
  repository: 'dictionaryTermRest',
  write: 'dictionaryTermWriter',
  hiddenFields: ['id'],
  metadata: 'referenceMetadata',
  links: [
    {
      field: 'appliesToCategories',
      entityConstructor: ProductCategory,
      repository: 'productCategoryRest',
      labelProperty: 'name',
      searchProperty: 'name',
    },
  ],
});

/**
 * How many categories one page of the list holds — and so how many the parent
 * picker reads to find a category's subtree. ADR 0062 caps the tree at five
 * levels, and a vocabulary past this size wants a server-side subtree query
 * rather than a bigger page.
 */
const CATEGORY_PAGE_SIZE = 200;

/** Read once: `ProductCategory` declares `parentId` its parent. */
const categoryTree = hierarchyOf(ProductCategory);

/**
 * What a category's parent picker may not offer: the category itself and every
 * category beneath it, either of which would make the tree a cycle.
 *
 * A hook because the subtree is other records. It reads the same page the list
 * asks for, under the same query key, and restricts nothing until that page
 * arrives, or on a create, which has no subtree yet. The service still refuses
 * a cycle with `409 categoryCycle`; this keeps the picker from offering one.
 */
const useOutsideOwnSubtree = (
  category: ProductCategory | undefined,
): FilterGroup<ProductCategory> | undefined => {
  const { items } = useDataLoading<ProductCategory, EntityRepositoryTag>({
    uc: loadUCFactory<ProductCategory>(),
    ctx: useMarketplaceAdminAdapters().productCategoryRest,
    initialPageSize: CATEGORY_PAGE_SIZE,
    queryKey: entityQueryScope(ProductCategory),
    enabled: category?.id != null,
  });
  if (category?.id == null || categoryTree === undefined) return undefined;
  const own = String(category.id);
  return {
    operator: 'and',
    values: [
      {
        property: 'id',
        operator: 'nin',
        values: [own, ...descendantsOf(items, categoryTree, own)],
      },
    ],
  };
};

export const productCategoryCrud = makeEntityCrud(ProductCategory, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: PRODUCT_CATEGORY_SURFACE.basePath,
  catalogKey: PRODUCT_CATEGORY_SURFACE.entityKey,
  repository: 'productCategoryRest',
  write: 'productCategoryWriter',
  hiddenFields: ['id'],
  metadata: 'referenceMetadata',
  useCases: 'productCategoryUseCases',
  // One page holds the whole tree, so the list renders every level of it.
  pageSize: CATEGORY_PAGE_SIZE,
  // The parent is another category in the same store (ADR 0062), chosen with
  // the same picker a specification's classification uses. The list renders
  // as a tree on its own, because the entity declares `parentId` its parent.
  links: [
    {
      field: 'parentId',
      entityConstructor: ProductCategory,
      repository: 'productCategoryRest',
      labelProperty: 'name',
      searchProperty: 'name',
      useBaseFiltering: useOutsideOwnSubtree,
    },
  ],
});

/**
 * A `ButtonLink` and not a `Button`, because the click is a navigation: it keeps
 * middle-click, open-in-new-tab and the status bar, and costs no client
 * boundary of its own. `useLocaleHref` because every internal href carries the
 * locale — an unprefixed one still resolves through the proxy, at the cost
 * of a round trip per click.
 */
function WizardLaunch({
  surface,
  labelKey,
}: {
  readonly surface: WizardSurface;
  readonly labelKey: string;
}) {
  const translateKey = useTranslateKey();
  const withLocale = useLocaleHref();

  return (
    <ButtonLink
      variant="secondary"
      size="sm"
      href={withLocale(surface.basePath)}
    >
      {translateKey(labelKey)}
    </ButtonLink>
  );
}

/** Only an active model is one a vendor fits a product to. */
const ACTIVE_DEVICE_MODELS: FilterGroup<DeviceModel> = {
  operator: 'and',
  values: [{ property: 'status', operator: 'eq', value: 'active' }],
};
const useActiveDeviceModels = () => ACTIVE_DEVICE_MODELS;

export const productCrud = makeEntityCrud(ProductSpecification, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: PRODUCT_SURFACE.basePath,
  catalogKey: PRODUCT_SURFACE.entityKey,
  repository: 'productRest',
  write: 'productWriter',
  // `code` is drawn by the create from the organization's counter.
  // Hiding it keeps it out of the form without keeping it out of the draft, so
  // an update carries it back — and the operator is not asked to type a value
  // the service overwrites.
  // The lifecycle members are the verbs' (ADR 0079 §1): `release`, `revise`,
  // `retire` and `obsolete` move them and the write path restores them from
  // what is stored, so an input for any of them would be a lie about who
  // decides it. They stay legible as list columns and in which verb the form
  // header offers.
  hiddenFields: [
    'id',
    'code',
    'specKey',
    'version',
    'lifecycleStatus',
    'validFrom',
    'validTo',
    'contentHash',
    // `set-characteristics`'s, which picks a dictionary term (ADR 0014).
    'characteristics',
  ],
  verbForms: { [CHARACTERISTICS_FORM]: CharacteristicsForm },
  // Without these two the form offers none of a version's four verbs.
  metadata: 'catalogMetadata',
  useCases: 'productUseCases',
  /**
   * The way into the guided alta, from the list it starts from.
   *
   * [ADR 0033](../../../../../../docs/adr/0033-the-screen-taxonomy.md) records
   * the cost of a type-first sidebar — an asistente sits far from the
   * definiciones it operates on — and names this as the mitigation: the wizard
   * is reachable from the record list it begins at, rather than gaining a second
   * nav placement.
   *
   * A link and **not** a `@useCase()` verb: every one of ADR 0035's nine cells
   * resolves to an action on records, and the only handler a
   * `collection:context-independent` verb reaches is `onBulkUseCase`, whose
   * contract is per-row outcomes. A launcher acts on no rows at all.
   */
  toolbar: (
    <EntityTableToolbar>
      <WizardLaunch
        surface={PRODUCT_SETUP_SURFACE}
        labelKey="r10c:marketplaceAdmin.wizard.productSetup.launch"
      />
      {/* A whole catalog at once, from a sheet (ADR 0084). */}
      <WizardLaunch
        surface={CATALOG_IMPORT_SURFACE}
        labelKey="r10c:marketplaceAdmin.wizard.catalogImport.title"
      />
    </EntityTableToolbar>
  ),
  // `brandId`/`categoryId` are plain `string` members, not `link`s: a typed
  // relation into another slice's store is neither a legal import nor a join we
  // would want. The picker writes the target's id straight into the draft and
  // `applyEntityLinks` skips a non-`link` descriptor, so the id stays the truth.
  //
  // The two target properties are stated rather than defaulted. A real `link`'s
  // accessor knows its target and can carry them; a scalar id's cannot, because
  // `ProductSpecification` may not import `catalog-reference` — that is the
  // whole point of ADR 0022 — so the fact lives at the only place that already
  // names the target type.
  links: [
    {
      field: 'brandId',
      entityConstructor: ProductBrand,
      repository: 'productBrandRest',
      labelProperty: 'name',
      searchProperty: 'name',
    },
    {
      field: 'categoryId',
      entityConstructor: ProductCategory,
      repository: 'productCategoryRest',
      labelProperty: 'name',
      searchProperty: 'name',
    },
    // A list of references (entifix 0030), edited by name. `universal` is no
    // record, so it is set in the guided alta, and shown here by name through
    // `UniversalFitLabels`; listing a model beside it is refused by the service.
    {
      field: 'fitsDeviceModelIds',
      entityConstructor: DeviceModel,
      repository: 'deviceModelRest',
      labelProperty: 'name',
      searchProperty: 'name',
      useBaseFiltering: useActiveDeviceModels,
    },
  ],
  /**
   * The specification's offerings, and the way to offer it (#564): the
   * region's "New" opens an offering create with this specification already
   * chosen. The product-setup wizard hands off here, because what it creates
   * is a specification — the offering is the next step, not one it took.
   */
  regions: specification => [
    <productOfferingCrud.RelatedList
      key="offerings"
      labelKey="r10c:marketplaceAdmin.product.regions.offerings"
      filtering={{
        operator: 'and',
        values: [
          {
            property: 'specificationId',
            operator: 'eq',
            value: String(specification.id),
          },
        ],
      }}
      prefill={{ specificationId: String(specification.id) }}
    />,
  ],
});

/**
 * What a host adds to the offering's page from **other** slices (ADR 0077 §2):
 * a related column read through another shell's adapter, and regions another
 * shell renders. Only the host composes them; this shell never imports
 * another shell.
 */
export interface ProductOfferingCrudWith {
  readonly related?: readonly EntityCrudRelated<MarketplaceAdminAdapters>[];
  readonly regions?: (offering: ProductOffering) => readonly ReactNode[];
}

/**
 * The offering's screens (#558, #564): its list with a price and a picture per
 * row, and its page with its pictures and prices under the form — each region
 * reading and writing through its own service, and only the form autosaving.
 *
 * Called with nothing it is this slice's page alone; the back office passes
 * the stock held of the offering, which lives in another slice.
 */
export const productOfferingCrudWith = ({
  related = [],
  regions,
}: ProductOfferingCrudWith = {}) =>
  makeEntityCrud(ProductOffering, {
    useAdapters: useMarketplaceAdminAdapters,
    basePath: PRODUCT_OFFERING_SURFACE.basePath,
    catalogKey: PRODUCT_OFFERING_SURFACE.entityKey,
    repository: 'productOfferingRest',
    write: 'productOfferingWriter',
    // Without these two the form renders `publish`/`unpublish` nowhere: absent
    // metadata keeps the pre-ADR-0026 behaviour, and a metadata source with no
    // handler renders buttons that do nothing.
    metadata: 'catalogMetadata',
    useCases: 'productOfferingUseCases',
    // ⚠️ `status` is hidden because it is **not the vendor's to write**. The two
    // verbs own it, the write path overwrites whatever the form sends
    // (`preserveOfferingLifecycle`), and asking the operator for it made a required
    // field out of a value they do not control — measured: a create blocked on
    // "Status is required" for a member that has a default and is server-owned.
    // The state stays legible on the list column and through which verb the form
    // offers; the field itself would be a lie about who decides it.
    // `statusChangedAt` joins them for the same reason and one more: it is the
    // moment the rebuild walk re-announces from, so an operator editing it would
    // silently move an offering's place in the projection's ordering.
    // `saleUnit` too (ADR 0082 §3): only `set-sale-unit` changes it, and the
    // save carries the stored unit across, so an input here would offer a
    // choice the write ignores. The step and minimum stay, read in its scale.
    hiddenFields: [
      'id',
      'status',
      'statusChangedAt',
      'saleUnit',
      // Server-owned: only `draw-on-stock` writes them (ADR 0082 §7).
      'stockOfferingId',
      'stockFactor',
      // Server-owned: only `set-variant` writes it (ADR 0085).
      'variantValues',
      // Server-owned: only `set-kit` writes them (ADR 0086).
      'kitComponents',
      'kitSize',
      // Server-owned: only `set-suggestions` writes it (ADR 0087).
      'suggestedOfferingIds',
      // `set-characteristic-values`'s, drawn from the pinned version.
      'characteristicValues',
    ],
    // `specificationId` is a plain `string` into the same store, and the picker
    // treats it exactly as it treats a cross-store id: `PICKABLE_TYPES` admits
    // `link` and `string`, and `applyEntityLinks` skips a non-`link` descriptor,
    // so the id stays the truth and the wrapper reconstructs from the draft.
    //
    // Both target properties are stated rather than defaulted, for the reason
    // `ProductSpecification` states its own: a scalar id's accessor cannot name
    // the target's members, and the default is `'name'` whether or not the target
    // has one.
    links: [
      {
        field: 'specificationId',
        entityConstructor: ProductSpecification,
        repository: 'productRest',
        labelProperty: 'name',
        searchProperty: 'name',
      },
    ],
    // `set-sale-unit` needs the unit it sets, so it opens this form rather
    // than posting from a button (ADR 0082 §3, entifix #315).
    verbForms: {
      [SALE_UNIT_FORM]: SaleUnitForm,
      [STOCK_SOURCE_FORM]: StockSourceForm,
      [KIT_FORM]: KitForm,
      [VARIANT_FORM]: VariantForm,
      [SUGGESTIONS_FORM]: SuggestionsForm,
      [CHARACTERISTIC_VALUES_FORM]: CharacteristicValuesForm,
    },
    related: [...OFFERING_RELATED_COLUMNS, ...related],
    regions: offering => [
      <OfferingImagesRegion key="images" offering={offering} />,
      <OfferingVariantsRegion key="variants" offering={offering} />,
      <productOfferingPriceCrud.RelatedList
        key="prices"
        labelKey="r10c:marketplaceAdmin.offering.regions.prices"
        filtering={{
          operator: 'and',
          values: [
            {
              property: 'offeringId',
              operator: 'eq',
              value: String(offering.id),
            },
          ],
        }}
        prefill={{ offeringId: String(offering.id) }}
      />,
      // Why the platform took it off the storefront, if it did: the shop's
      // own holds on it, held and released (ADR 0099).
      <offeringHoldCrud.RelatedList
        key="holds"
        labelKey="r10c:marketplaceAdmin.offering.regions.holds"
        filtering={{
          operator: 'and',
          values: [
            {
              property: 'offeringId',
              operator: 'eq',
              value: String(offering.id),
            },
          ],
        }}
      />,
      ...(regions?.(offering) ?? []),
    ],
  });

export const productOfferingCrud = productOfferingCrudWith();

export const productOfferingPriceCrud = makeEntityCrud(ProductOfferingPrice, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: PRODUCT_OFFERING_PRICE_SURFACE.basePath,
  catalogKey: PRODUCT_OFFERING_PRICE_SURFACE.entityKey,
  repository: 'productOfferingPriceRest',
  write: 'productOfferingPriceWriter',
  // Served affordances and a runner, or `set-price-tiers` renders nowhere.
  metadata: 'catalogMetadata',
  useCases: 'productOfferingPriceUseCases',
  // `tiers` too (ADR 0082 §8): only `set-price-tiers` writes them, through
  // the form below that reads the offering's unit, and the save carries the
  // stored ones across — a row editor here would offer edits the write drops.
  hiddenFields: ['id', 'tiers'],
  verbForms: { [PRICE_TIERS_FORM]: PriceTiersForm },
  links: [
    {
      field: 'offeringId',
      entityConstructor: ProductOffering,
      repository: 'productOfferingRest',
      labelProperty: 'name',
      searchProperty: 'name',
    },
  ],
});

/**
 * What each catalog import did (ADR 0084), newest first. Nothing here writes:
 * the import verb is reached through its wizard, which the toolbar opens.
 */
export const catalogImportCrud = makeEntityCrud(CatalogImport, {
  useAdapters: useMarketplaceAdminAdapters,
  basePath: CATALOG_IMPORT_LIST_SURFACE.basePath,
  catalogKey: CATALOG_IMPORT_LIST_SURFACE.entityKey,
  repository: 'catalogImportRest',
  metadata: 'catalogMetadata',
  hiddenFields: ['id'],
  initialSorting: { 0: { property: 'importedAt', type: 'desc' } },
  toolbar: (
    <EntityTableToolbar>
      <WizardLaunch
        surface={CATALOG_IMPORT_SURFACE}
        labelKey="r10c:marketplaceAdmin.wizard.catalogImport.title"
      />
    </EntityTableToolbar>
  ),
});

export const DeviceModelListClientPage = deviceModelCrud.ListPage;
export const DictionaryTermListClientPage = dictionaryTermCrud.ListPage;
export const DictionaryTermSingleViewClientPage =
  dictionaryTermCrud.SingleViewPage;
export const DeviceModelSingleViewClientPage = deviceModelCrud.SingleViewPage;
export const ProductBrandListClientPage = productBrandCrud.ListPage;
export const ProductBrandSingleViewClientPage = productBrandCrud.SingleViewPage;
export const ProductCategoryListClientPage = productCategoryCrud.ListPage;
export const ProductCategorySingleViewClientPage =
  productCategoryCrud.SingleViewPage;
export const ProductListClientPage = productCrud.ListPage;
export const ProductSingleViewClientPage = productCrud.SingleViewPage;
export const ProductOfferingListClientPage = productOfferingCrud.ListPage;
export const ProductOfferingSingleViewClientPage =
  productOfferingCrud.SingleViewPage;
export const ProductOfferingPriceListClientPage =
  productOfferingPriceCrud.ListPage;
export const ProductOfferingPriceSingleViewClientPage =
  productOfferingPriceCrud.SingleViewPage;
export const CatalogImportListClientPage = catalogImportCrud.ListPage;
export const CatalogImportSingleViewClientPage =
  catalogImportCrud.SingleViewPage;

/**
 * The catalog's generated screens, as a list the workspace registry walks.
 *
 * The six named re-exports above are the **routes'** entry points — a Next page
 * file imports one by name — and stay. This is the other consumer: a registry
 * that used to restate all three keys and both page components by hand, once per
 * map, and silently served nothing for a key it had missed.
 *
 * Each keeps its concrete entity type: since entifix 0.21.0 a crud's
 * `RelatedList` is typed by its own entity, so `EntityCrud<T>` is invariant and
 * erasing to `EntityCrud<Entity>` would not type. A consumer that walks the list
 * reads only the members every crud shares.
 */
export const MARKETPLACE_ADMIN_CRUDS = [
  productCrud,
  productOfferingCrud,
  productOfferingPriceCrud,
  productBrandCrud,
  productCategoryCrud,
  deviceModelCrud,
  dictionaryTermCrud,
  catalogImportCrud,
] as const;
