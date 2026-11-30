import { EntityRepositoryTag } from '@entifix/business';
import type {
  EntifixFailure,
  EntityFilter,
  EntityLoadRequest,
  EntityPage,
} from '@entifix/core';
import { UNIVERSAL_DEVICE_MODEL } from '@r10c/business-ts-catalog-contracts';
import type { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import { Effect } from 'effect';

import {
  everyWord,
  type SearchContext,
  searchRequest,
  type SearchState,
} from './search-query.js';

/**
 * What every read here requires: the `PublishedOffering` repository, and
 * nothing else. Which transport answers is the caller's choice, made at
 * composition.
 */
export type OfferingRead<A> = Effect.Effect<
  A,
  EntifixFailure,
  EntityRepositoryTag
>;

export interface OfferingQuery {
  /**
   * Category **ids**, as the projection stores them: an offering in any of
   * them matches. A category page passes its whole subtree (ADR 0062), a
   * related-products strip passes one.
   *
   * Not codes: a URL carries the code, and resolving it is a read of the
   * reference vocabulary — another domain's store, so another cell. The caller
   * resolves the slug and the tree and hands the ids over, and an unknown slug
   * never reaches this read at all.
   */
  readonly categoryIds?: readonly string[];
  /** Free text, matched against the offering name. */
  readonly search?: string;
  /**
   * Only offerings the projection says are in stock — a hint, not a promise
   * (ADR 0010). The home page's featured strip asks for it, because a shop
   * window full of "Sin existencias" sells nothing.
   */
  readonly availableOnly?: boolean;
  /**
   * A `sortable` member of `PublishedOffering`. The home page's newest strip
   * sorts on `publishedAt`, descending; a price sorts on `amountPerThousand`,
   * since `amount` is quoted per one, per hundred or per thousand.
   */
  readonly sort?: 'name' | 'code' | 'amountPerThousand' | 'publishedAt';
  readonly direction?: 'asc' | 'desc';
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * Every read here, straight through the repository: the load use case's tag
 * carries no entity type, so going through it would need a cast that the
 * typed `repository.load<PublishedOffering>` does not.
 */
const load = (
  request: EntityLoadRequest<PublishedOffering>,
): OfferingRead<EntityPage<PublishedOffering>> =>
  Effect.gen(function* () {
    const repository = yield* EntityRepositoryTag;
    return yield* repository.load<PublishedOffering>(request);
  });

/** The published catalog, filtered the way the query asks. */
export const loadOfferings = (
  query: OfferingQuery = {},
): OfferingRead<EntityPage<PublishedOffering>> => {
  const filtering: EntityFilter<PublishedOffering>[] = [
    ...(query.categoryIds !== undefined
      ? [
          {
            property: 'categoryId',
            operator: 'in',
            values: [...query.categoryIds],
          } satisfies EntityFilter<PublishedOffering>,
        ]
      : []),
    // Every word of the term, anywhere in what the offering is searched by
    // (#774) — the one rule the search page's address applies too.
    ...(query.search
      ? everyWord(query.search).values.map(
          word => word as EntityFilter<PublishedOffering>,
        )
      : []),
    ...(query.availableOnly
      ? [
          {
            property: 'availableHint',
            operator: 'eq',
            value: true,
          } satisfies EntityFilter<PublishedOffering>,
        ]
      : []),
  ];

  return load({
    page: query.page,
    pageSize: query.pageSize,
    sorting: query.sort
      ? [{ 0: { property: query.sort, type: query.direction ?? 'asc' } }]
      : undefined,
    filtering: filtering.length > 0 ? filtering : undefined,
  });
};

/**
 * One page of a search or a category listing, as its address states it: the
 * request is the codec's (`searchRequest`), so the URL and the read can never
 * disagree about what a parameter means.
 */
export const searchOfferings = (
  state: SearchState,
  context: SearchContext,
): OfferingRead<EntityPage<PublishedOffering>> =>
  load(searchRequest(state, context));

/**
 * One published offering by the id the URL slug carries.
 *
 * ⚠️ **`load` with a filter, never `get`** (ADR 0049). `PublishedOffering.id`
 * *is* the offering id — the projector assigns it — so a `get` would resolve;
 * it would also make an absent offering a failure beside an outage's, where
 * an empty page keeps "no such product" a value the page renders. `offeringId` is declared `filterable` for exactly
 * this read.
 */
export const getOffering = (
  offeringId: string,
): OfferingRead<PublishedOffering | undefined> =>
  load({
    filtering: [{ property: 'offeringId', operator: 'eq', value: offeringId }],
    pageSize: 1,
  }).pipe(Effect.map(page => page.items[0]));

/** The most variants one product page lists. */
export const VARIANT_SIBLINGS_PAGE = 100;

/**
 * The other variants of an offering's product, the offering included — the
 * published offerings of its seller in its variant group (ADR 0085). An
 * offering in no group has none, and nothing is read.
 */
export const getVariantSiblings = (
  offering: Pick<PublishedOffering, 'vendorId' | 'variantGroup'>,
): OfferingRead<readonly PublishedOffering[]> =>
  offering.variantGroup === undefined
    ? Effect.succeed([])
    : load({
        filtering: [
          { property: 'vendorId', operator: 'eq', value: offering.vendorId },
          {
            property: 'variantGroup',
            operator: 'eq',
            value: offering.variantGroup,
          },
        ],
        pageSize: VARIANT_SIBLINGS_PAGE,
      }).pipe(Effect.map(page => page.items));

/**
 * The published offerings of one seller among `ids`, in the order `ids` names
 * them. One no longer published is left off rather than read as a failure;
 * another seller's is left off too, which is how a stale or forged id never
 * puts a stranger's product beside this one.
 */
export const getOfferingsByIds = (
  vendorId: string,
  ids: readonly string[],
): OfferingRead<readonly PublishedOffering[]> =>
  ids.length === 0
    ? Effect.succeed([])
    : load({
        filtering: [
          { property: 'vendorId', operator: 'eq', value: vendorId },
          { property: 'offeringId', operator: 'in', values: [...ids] },
        ],
        pageSize: ids.length,
      }).pipe(
        Effect.map(page =>
          ids.flatMap(id => page.items.filter(item => item.offeringId === id)),
        ),
      );

/**
 * The published offerings a kit holds, in the kit's order (ADR 0086): what
 * the product page lists as included. A component no longer published is left
 * off rather than the page; an offering that is no kit reads nothing.
 */
export const getKitComponents = (
  offering: Pick<PublishedOffering, 'vendorId' | 'kitComponents'>,
): OfferingRead<readonly PublishedOffering[]> =>
  getOfferingsByIds(
    offering.vendorId,
    (offering.kitComponents ?? []).map(component => component.offeringId),
  );

/** The most offerings the fit rule weighs for one "bought together" strip. */
export const COMPATIBLE_PAGE = 24;

/**
 * The seller's other offerings made for a phone this one is made for, in
 * another category — the candidates of the "bought together" fit rule
 * (ADR 0087 §6). `universal`
 * is left out of the question: it fits everything, so it says nothing about
 * what goes together. An offering that names no phone reads nothing.
 */
export const getCompatible = (
  offering: Pick<
    PublishedOffering,
    'offeringId' | 'vendorId' | 'fitsDeviceModelIds'
  > & { readonly categoryId?: string | undefined },
): OfferingRead<readonly PublishedOffering[]> => {
  const phones = (offering.fitsDeviceModelIds ?? []).filter(
    id => id !== UNIVERSAL_DEVICE_MODEL,
  );
  return phones.length === 0
    ? Effect.succeed([])
    : load({
        filtering: [
          { property: 'vendorId', operator: 'eq', value: offering.vendorId },
          { property: 'fitsDeviceModelIds', operator: 'in', values: phones },
          // Another category, asked of the store rather than of the page: a
          // seller with a page of cases for one phone still reaches its
          // protectors.
          ...(offering.categoryId === undefined
            ? []
            : [
                {
                  property: 'categoryId' as const,
                  operator: 'ne' as const,
                  value: offering.categoryId,
                },
              ]),
        ],
        pageSize: COMPATIBLE_PAGE,
      }).pipe(
        Effect.map(page =>
          page.items.filter(item => item.offeringId !== offering.offeringId),
        ),
      );
};

/** The most offerings a listing's variant counts read in one request. */
export const VARIANT_COUNT_PAGE = 500;

/**
 * The key a listing's variant counts are kept under: the vendor **and** the
 * group. A group is the specification's code, which each organization numbers
 * on its own (`PRD-001` in two stores is two products), so a group alone
 * would add one vendor's variants to another's count.
 */
export const variantCountKey = (
  offering: Pick<PublishedOffering, 'vendorId'> & {
    readonly variantGroup: string;
  },
): string => `${offering.vendorId}\u0000${offering.variantGroup}`;

/**
 * How many published variants each group on a listing page holds, by
 * {@link variantCountKey} (ADR 0085 §7): one read for the whole page, and none
 * when the page holds no variant. Paging and facets stay one card per
 * offering; this only says how many more a card's product comes in.
 */
export const getVariantCounts = (
  offerings: readonly Pick<PublishedOffering, 'vendorId' | 'variantGroup'>[],
): OfferingRead<ReadonlyMap<string, number>> => {
  const grouped = offerings.flatMap(offering =>
    offering.variantGroup === undefined
      ? []
      : [{ vendorId: offering.vendorId, variantGroup: offering.variantGroup }],
  );
  const wanted = new Set(grouped.map(variantCountKey));
  return grouped.length === 0
    ? Effect.succeed(new Map())
    : load({
        filtering: [
          {
            property: 'vendorId',
            operator: 'in',
            values: Array.from(new Set(grouped.map(one => one.vendorId))),
          },
          {
            property: 'variantGroup',
            operator: 'in',
            values: Array.from(new Set(grouped.map(one => one.variantGroup))),
          },
        ],
        pageSize: VARIANT_COUNT_PAGE,
      }).pipe(
        Effect.map(page => {
          const counts = new Map<string, number>();
          for (const item of page.items) {
            // The two filters cross: vendor A's group may be read for vendor
            // B, and is not B's product.
            const key = variantCountKey({
              vendorId: item.vendorId,
              variantGroup: String(item.variantGroup),
            });
            if (wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return counts;
        }),
      );
};
