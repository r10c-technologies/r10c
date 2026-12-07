import { type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Cluster,
  PaginationLinks,
  SegmentedNav,
  Stack,
  Text,
} from '@entifix/react-controls/primitives';
import {
  categoryName,
  categorySubtree,
  DeviceModel,
  DictionaryTerm,
  ProductBrand,
  ProductCategory,
  termAppliesTo,
  termLabel,
} from '@r10c/business-ts-catalog-reference';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import { PublishedVendor } from '@r10c/business-ts-marketplace-vendor';
import {
  loadBrands,
  loadCategories,
  loadDeviceModels,
  loadDictionaryTerms,
} from '@r10c/implementation-catalog-reference-next';
import {
  characteristicFacets,
  type CountedFacet,
  defaultSort,
  loadCharacteristicCounts,
  loadOfferingFacetCounts,
  type OfferingFacetCounts,
  offeringFacets,
  rollUpFacet,
  SEARCH_PAGE_SIZE,
  searchHref,
  searchOfferings,
  searchRequest,
  type SearchSort,
  type SearchState,
  sortsFor,
} from '@r10c/implementation-marketplace-catalog-next';
import { loadVendors } from '@r10c/implementation-marketplace-vendor-next';
import { FacetPanel, NarrowDisclosure } from '@r10c/utils-react-ui';
import { cacheLife } from 'next/cache';

import { CATALOG_CACHE } from './catalog-cache';
import { emptyPage, runRead, runReadOutcome } from './catalog-reads';
import { CatalogUnavailable } from './catalog-unavailable';
import { characteristicValueText } from './characteristics';
import { MyPhone } from './my-phone';
import { loadCardNames, OfferingGrid } from './offering-grid';

/** Each order's label in the `storefront.listing.sorts` catalog. */
const SORT_LABEL = {
  relevance: 'storefront.listing.sorts.relevance',
  'price-asc': 'storefront.listing.sorts.priceAsc',
  'price-desc': 'storefront.listing.sorts.priceDesc',
  newest: 'storefront.listing.sorts.newest',
  name: 'storefront.listing.sorts.name',
} as const satisfies Record<SearchSort, string>;

export interface OfferingListingProps {
  readonly locale: Locale;
  /** The listing's own path, without the locale: every link leads back here. */
  readonly path: string;
  readonly state: SearchState;
  /**
   * A category the page itself stands for. Its whole subtree is matched
   * (ADR 0062), the address does not repeat it, and the panel offers no
   * category facet, because the path already chose one.
   */
  readonly categoryId?: string;
  /**
   * A seller the page itself stands for (#675): only their offerings are
   * listed, the address does not repeat them, and the panel offers no seller
   * facet, because the path already chose one.
   */
  readonly vendorId?: string;
  /** What to say when nothing matched, already translated. */
  readonly emptyLabel: string;
}

/**
 * The search composition: facets, a count, the sort, a page of cards and the
 * page links, all read from one address and all written back as links.
 *
 * Search and every category page render this, so a category is a facet set
 * in advance rather than a second listing (#342). Nothing here runs in the
 * browser: a facet or a sort is a link, the price is a GET form, and the pager
 * is entifix's server `PaginationLinks`.
 *
 * The vocabulary reads (categories, brands, sellers) are what the facets and
 * the category subtree are built from. Each one degrades on its own, so a
 * failed brand read leaves the panel without brands rather than the page
 * without products.
 */
export async function OfferingListing({
  locale,
  path,
  state,
  categoryId,
  vendorId,
  emptyLabel,
}: OfferingListingProps) {
  // Keyed by every prop, the parsed search included: one entry per distinct
  // listing, each reused for the catalog's lifetime — unless the read failed,
  // below.
  'use cache';

  const t = getServerTFor(locale, 'r10c');
  const controls = getServerTFor(locale, 'controls');

  const [categories, brands, vendors, deviceModels, terms] = await Promise.all([
    runRead(
      ProductCategory,
      loadCategories(locale),
      emptyPage<ProductCategory>(),
    ),
    runRead(ProductBrand, loadBrands(), emptyPage<ProductBrand>()),
    runRead(PublishedVendor, loadVendors(), []),
    // A failed read leaves the listing without "my phone", never without
    // products.
    runRead(DeviceModel, loadDeviceModels(), emptyPage<DeviceModel>()),
    // Nor without characteristics to filter by (ADR 0014).
    runRead(DictionaryTerm, loadDictionaryTerms(), emptyPage<DictionaryTerm>()),
  ]);

  const term = state.q[0];
  // A relevance order needs a term: a stale `?sort=relevance` with none falls
  // back to the default rather than to every offering tied.
  const asked = state.sort[0] as SearchSort | undefined;
  const sort =
    asked !== undefined && sortsFor(term).includes(asked)
      ? asked
      : defaultSort(term);
  const searched: SearchState = {
    ...state,
    sort: [sort],
    category: categoryId === undefined ? state.category : [categoryId],
    seller: vendorId === undefined ? state.seller : [vendorId],
  };
  // On a failed category read the subtree is the category alone, so the
  // listing degrades to its flat answer rather than to nothing.
  const context = {
    subtreeOf: (id: string) => categorySubtree(categories.items, id),
  };
  // A category page offers no category facet, and a seller's page no seller
  // facet, so neither counts one.
  const counted: readonly CountedFacet[] = [
    ...(categoryId === undefined ? (['category'] as const) : []),
    'brand',
    ...(vendorId === undefined ? (['seller'] as const) : []),
  ];

  // The dictionary terms that describe what this listing holds: those naming
  // its category or one above it, or none (ADR 0014). A listing with no
  // category — a search, a seller — offers every term, and shows the ones
  // its results hold.
  const listed = searched.category[0];
  const trail =
    listed === undefined
      ? undefined
      : [
          listed,
          ...categories.items
            .filter(one =>
              categorySubtree(categories.items, String(one.id)).includes(
                listed,
              ),
            )
            .map(one => String(one.id)),
        ];
  const facetTerms = terms.items
    .filter(one => trail === undefined || termAppliesTo(one, trail))
    .map(one => ({
      code: one.code,
      label: termLabel(one, locale),
      valueType: one.valueType,
      ...(one.unit === undefined ? {} : { unit: one.unit }),
    }));
  const withChoices = (choices: readonly string[]) =>
    searchRequest(
      { ...searched, ch: [...choices], page: [], sort: [] },
      context,
    ).filtering;

  // Three reads in parallel: the page, and the counts beside its filters. A
  // failed count renders the panel without numbers, never the page without
  // products.
  const [{ value: result, failed }, counts, characteristicCounts] =
    await Promise.all([
      runReadOutcome(
        PublishedOffering,
        searchOfferings(searched, context),
        emptyPage<PublishedOffering>(),
      ),
      runRead(
        PublishedOffering,
        loadOfferingFacetCounts(searched, context, counted),
        {} as OfferingFacetCounts,
      ),
      runRead(
        PublishedOffering,
        loadCharacteristicCounts(
          searched.ch,
          facetTerms.map(one => one.code),
          withChoices,
        ),
        new Map(),
      ),
    ]);

  // The brands and sellers its cards name, read once for the page (#567).
  const names = await loadCardNames(result.items);

  // One `cacheLife` per invocation, chosen by the outcome: a failure is kept
  // for seconds rather than the catalog's minutes, so Retry asks the backend
  // again, and a page built with no fleet does not prerender it (#533). A
  // failed name read counts too: the cards render without seller lines, and
  // that render must not outlive the outage.
  if (failed || names.failed) cacheLife('seconds');
  else cacheLife(CATALOG_CACHE);

  const roots = categories.items.filter(category => !category.parentId);

  const href = localeHref(locale, path);
  const current = Number(state.page[0] ?? '1');

  const words = {
    yes: t('storefront.characteristics.yes'),
    no: t('storefront.characteristics.no'),
  };
  const facets = offeringFacets({
    path: href,
    state,
    choices: {
      // The roots only: the facet matches a whole subtree, and a root's page
      // is where its children are offered.
      ...(categoryId === undefined
        ? {
            category: roots.map(category => ({
              id: String(category.id),
              name: categoryName(category, locale),
            })),
          }
        : {}),
      brand: brands.items
        .filter(brand => brand.status === 'active')
        .map(brand => ({ id: String(brand.id), name: brand.name })),
      ...(vendorId === undefined
        ? {
            // A suspended seller sells nothing here, so it is no choice either
            // (ADR 0097).
            seller: vendors
              .filter(vendor => !vendor.suspended)
              .map(vendor => ({
                id: vendor.vendorId,
                name: vendor.displayName,
              })),
          }
        : {}),
    },
    counts: {
      ...counts,
      // Counted per node, offered per root: a root keeps what its whole
      // subtree holds, as choosing it matches its whole subtree (ADR 0062).
      ...(counts.category === undefined
        ? {}
        : {
            category: rollUpFacet(
              counts.category,
              Object.fromEntries(
                roots.map(root => [
                  String(root.id),
                  categorySubtree(categories.items, String(root.id)),
                ]),
              ),
            ),
          }),
    },
    labels: {
      category: t('storefront.listing.facets.category'),
      brand: t('storefront.listing.facets.brand'),
      seller: t('storefront.listing.facets.seller'),
      price: t('storefront.listing.facets.price'),
      available: t('storefront.listing.facets.available'),
      min: t('storefront.listing.facets.min'),
      max: t('storefront.listing.facets.max'),
      apply: t('storefront.listing.facets.apply'),
    },
  }).concat(
    characteristicFacets({
      terms: facetTerms,
      chosen: state.ch,
      counts: characteristicCounts,
      hrefWith: choices => searchHref(href, state, { ch: choices }),
      valueLabel: (one, value) =>
        characteristicValueText(
          { valueType: one.valueType, value, unit: one.unit },
          locale,
          words,
        ),
    }),
  );

  // What the folded panel's summary counts: each facet in force once, the
  // price once whichever bounds it has, and no category on a category page,
  // whose path chose it.
  const activeFilters =
    state.brand.length +
    (vendorId === undefined ? state.seller.length : 0) +
    state.model.length +
    (categoryId === undefined ? state.category.length : 0) +
    (state.min.length + state.max.length > 0 ? 1 : 0) +
    state.available.length +
    state.ch.length;

  return (
    <div className="grid grid-cols-1 gap-s sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-l">
      <FacetPanel
        label={t('storefront.listing.filters')}
        facets={facets}
        collapsible={{
          summary: t('storefront.listing.filtersSummary', {
            count: activeFilters,
          }),
        }}
      >
        <MyPhone
          href={href}
          state={state}
          models={deviceModels.items}
          labels={{
            label: t('storefront.listing.myPhone.label'),
            choose: t('storefront.listing.myPhone.choose'),
            apply: t('storefront.listing.myPhone.apply'),
            showing: t('storefront.listing.myPhone.showing', {
              model:
                deviceModels.items.find(
                  one => String(one.id) === state.model[0],
                )?.name ?? '',
            }),
            forget: t('storefront.listing.myPhone.forget'),
          }}
        />
      </FacetPanel>

      <Stack gap="s">
        <Cluster gap="s" justify="between">
          <Text muted>
            {t('storefront.listing.results', { count: result.total })}
          </Text>
          {/* The bare label, not the order in force: at 320px a summary
              naming it no longer shared a row with the count (#529). The
              order in force is marked inside, `aria-current="true"` — one
              page in several orders, never several pages. */}
          <NarrowDisclosure summary={t('storefront.listing.sort')}>
            <SegmentedNav
              kind="sort"
              label={t('storefront.listing.sort')}
              items={sortsFor(term).map(value => ({
                key: value,
                label: t(SORT_LABEL[value]),
                href: searchHref(href, state, { sort: [value] }),
                current: value === sort,
              }))}
            />
          </NarrowDisclosure>
        </Cluster>

        {failed ? (
          <CatalogUnavailable
            locale={locale}
            retryHref={searchHref(href, state, {})}
          />
        ) : (
          <OfferingGrid
            locale={locale}
            layout="listing"
            idScope="listing"
            offerings={result.items}
            names={names}
            returnTo={searchHref(href, state, {})}
            emptyLabel={emptyLabel}
          />
        )}

        <PaginationLinks
          currentPage={current}
          pageSize={SEARCH_PAGE_SIZE}
          totalItems={result.total}
          // i18next 27's `TFunction` is not assignable to the controls'
          // `Translate`, so the pagination gets the call it declares.
          t={(key, params) => (params ? controls(key, params) : controls(key))}
          // Page 1 is the bare address, as the codec writes it.
          hrefFor={target =>
            searchHref(href, state, {
              page: target === 1 ? [] : [String(target)],
            })
          }
        />
      </Stack>
    </div>
  );
}
