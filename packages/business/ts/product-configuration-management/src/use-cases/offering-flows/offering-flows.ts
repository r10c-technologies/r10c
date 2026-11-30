import {
  type EntityRepository,
  EntityRepositoryFactoryTag,
  EntityRepositoryTag,
  TenantDirectoryTag,
} from '@entifix/business';
import {
  type BulkOutcome,
  type EntityId,
  type EntitySelection,
  Failure,
  isFailure,
  loadRequestFor,
} from '@entifix/core';
import { refuseSelectionAbove } from '@r10c/business-ts-common';
import {
  DEFAULT_SALE_UNIT,
  isPricePer,
  isSellableRule,
  priceTiersRefusal,
  VariantInvalid,
} from '@r10c/business-ts-sales-vocabulary';
import { Effect, Option, Schema } from 'effect';

import { ProductOffering } from '../../entities/product-offering';
import { ProductOfferingPrice } from '../../entities/product-offering-price';
import { ProductSpecification } from '../../entities/product-specification';
import { OfferingCatalogTag } from '../../ports/offering-catalog';
import type { OfferingTransition } from '../../values/offering-transition';
import { isSku, normalizedSku, SkuInvalid } from '../../values/sku';
import { refuseSpecificationMedia } from '../../values/specification-media';
import {
  PricePerInvalid,
  SaleRuleInvalid,
} from '../set-sale-unit/sale-unit-failures';
import { seriesOf } from '../set-variant/series';
import {
  OfferingPriceRepositoryTag,
  OfferingSpecificationRepositoryTag,
  transitionOffering,
  TransitionOfferingInputTag,
} from '../transition-offering/transition-offering';

export const OFFERING_CHANGED = 'offeringChanged';

/** Another transition landed between this one's read and its write. */
export class OfferingChanged extends Failure.conflict<OfferingChanged>()(
  'OfferingChanged',
  OFFERING_CHANGED,
  { id: Schema.String },
  {
    message: () =>
      'another change to this offering landed first; reload it and try again',
  },
) {}

/**
 * The most rows one bulk request takes: a bulk action over more is a saga,
 * not a request (#121), so a larger selection is refused whole.
 */
const BULK_SELECTION_CAP = 500;

const REBUILD_PAGE_SIZE = 100;

/** The three repositories a transition reads, from the organization's store. */
const decide = (input: {
  readonly organizationId: string;
  readonly id: EntityId;
  readonly transition: OfferingTransition;
  readonly source: string;
  readonly at: Date;
  readonly restating?: boolean;
}) =>
  Effect.gen(function* () {
    const factory = yield* EntityRepositoryFactoryTag;
    const scope = { organizationId: input.organizationId };
    return yield* transitionOffering.pipe(
      Effect.provideService(
        EntityRepositoryTag,
        yield* factory.for(ProductOffering, scope),
      ),
      Effect.provideService(
        OfferingPriceRepositoryTag,
        yield* factory.for(ProductOfferingPrice, scope),
      ),
      Effect.provideService(
        OfferingSpecificationRepositoryTag,
        yield* factory.for(ProductSpecification, scope),
      ),
      Effect.provideService(TransitionOfferingInputTag, {
        id: input.id,
        transition: input.transition,
        vendorId: input.organizationId,
        source: input.source,
        at: input.at,
        restating: input.restating,
      }),
    );
  });

/**
 * Publish or unpublish one offering: decide, then commit the offering and its
 * announcement only if nobody moved it in between. A lost race answers
 * {@link OfferingChanged} — a `409` the vendor retries against what is now
 * there — rather than a second announcement for one click.
 */
export const transitionOfferingFor = (input: {
  readonly organizationId: string;
  readonly id: EntityId;
  readonly transition: OfferingTransition;
  readonly source: string;
}) =>
  Effect.gen(function* () {
    const decision = yield* decide({ ...input, at: new Date() });
    const catalog = yield* OfferingCatalogTag;
    const committed = yield* catalog.commitTransition(
      input.organizationId,
      decision.offering,
      decision.from,
      decision.event,
    );
    if (committed === 'changed') {
      return yield* new OfferingChanged({ id: String(input.id) });
    }
    // The write moved the revision; answer the one now stored, so a form
    // that reloads from this answer saves against it rather than a 409.
    decision.offering.revision = (decision.offering.revision ?? 0) + 1;
    return decision.offering;
  });

/**
 * The same verb over a selection (#216). One row's refusal never ends the
 * run: each id answers its own outcome, carrying the refusal's code.
 */
export const transitionOfferingSelection = (input: {
  readonly organizationId: string;
  readonly selection: EntitySelection<ProductOffering>;
  readonly transition: OfferingTransition;
  readonly source: string;
}) =>
  Effect.gen(function* () {
    const { selection } = input;
    // `Array.from`, never a spread: SWC's loose helper wraps a `Set`.
    const ids: readonly EntityId[] =
      selection.mode === 'ids'
        ? Array.from(selection.ids)
        : yield* Effect.gen(function* () {
            const factory = yield* EntityRepositoryFactoryTag;
            const offerings = yield* factory.for(ProductOffering, {
              organizationId: input.organizationId,
            });
            const page = yield* offerings.load<ProductOffering>(
              loadRequestFor(selection, {
                page: 1,
                pageSize: BULK_SELECTION_CAP + selection.excluded.size + 1,
              }),
            );
            const excluded = Array.from(selection.excluded).map(String);
            return page.items
              .map(item => item.id)
              .filter(id => excluded.indexOf(String(id)) === -1);
          });
    // Refused whole, before any row is touched: acting on the first
    // BULK_SELECTION_CAP rows and saying nothing about the rest is the silent
    // truncation ADR 0035 rules out.
    yield* refuseSelectionAbove(BULK_SELECTION_CAP, ids.length);

    const outcomes: BulkOutcome[] = [];
    for (const id of ids) {
      outcomes.push(
        yield* transitionOfferingFor({ ...input, id }).pipe(
          Effect.as<BulkOutcome>({ id, ok: true }),
          // Each row answers its own failure's code; one row never ends the run.
          Effect.catch(failure =>
            Effect.succeed<BulkOutcome>({
              id,
              ok: false,
              code: failure.code,
            }),
          ),
        ),
      );
    }
    return outcomes;
  });

/**
 * ⚠️ **`status`, `saleUnit`, the stock source and the variant are
 * server-owned** (ADR 0047, ADR 0082 §3 and §7, ADR 0085): a
 * save carries the stored values across, whatever the body said, and a new
 * offering starts `draft`, sold in `UN`. Without this the publish verb would
 * be decoration — a `PUT` could set `published` with no price check and no
 * announcement — and a `PUT` could change what every stored quantity means.
 *
 * It also refuses a step and minimum that sell nothing ({@link SaleRuleInvalid}),
 * so nothing unsellable reaches a publication.
 */
export const preserveOfferingLifecycle = (
  offering: ProductOffering,
  organizationId: string,
) =>
  Effect.gen(function* () {
    const stored = yield* storedOffering(offering, organizationId);
    if (Option.isNone(stored)) {
      offering.status = 'draft';
      offering.statusChangedAt = undefined;
      // A new offering is sold one by one until `set-sale-unit` says
      // otherwise: a unit chosen in the same body as a step would leave the
      // step's meaning to whichever field the form happened to send first.
      offering.saleUnit = DEFAULT_SALE_UNIT;
      // A new offering draws on no base until `draw-on-stock` says so, and
      // is no variant until `set-variant` says so (ADR 0085).
      offering.stockOfferingId = undefined;
      offering.stockFactor = undefined;
      offering.variantValues = undefined;
      // Nor a kit until `set-kit` says so (ADR 0086).
      offering.kitComponents = undefined;
      offering.kitSize = undefined;
      // Nor does it suggest anything until `set-suggestions` says so (ADR 0087).
      offering.suggestedOfferingIds = undefined;
      // Nor states a characteristic until `set-characteristic-values` says
      // so, against the version it pins (ADR 0014).
      offering.characteristicValues = undefined;
    } else {
      offering.status = stored.value.status;
      offering.statusChangedAt = stored.value.statusChangedAt;
      offering.saleUnit = stored.value.saleUnit;
      offering.stockOfferingId = stored.value.stockOfferingId;
      offering.stockFactor = stored.value.stockFactor;
      offering.variantValues = stored.value.variantValues;
      offering.kitComponents = stored.value.kitComponents;
      offering.kitSize = stored.value.kitSize;
      offering.suggestedOfferingIds = stored.value.suggestedOfferingIds;
      // Kept across a re-pin: publication joins them to the pinned version's
      // rows by code, so a value the new version does not declare is simply
      // not published, and nothing a vendor typed is lost.
      offering.characteristicValues = stored.value.characteristicValues;
      // A variant belongs to its product: pinning another version of the same
      // series keeps it, moving it to another product would leave a colour
      // nobody else's axes agree with (ADR 0085).
      if (
        (stored.value.variantValues?.length ?? 0) > 0 &&
        stored.value.specificationId !== offering.specificationId &&
        (yield* seriesOf(organizationId, stored.value.specificationId)) !==
          (yield* seriesOf(organizationId, offering.specificationId))
      ) {
        return yield* new VariantInvalid({ problem: 'productChanged' });
      }
    }
    // Every write path reaches here, so the SKU is shaped once, for all.
    offering.sku = normalizedSku(offering.sku);
    if (offering.sku !== undefined && !isSku(offering.sku)) {
      return yield* new SkuInvalid({ sku: offering.sku });
    }
    // An offering's own pictures enter here, so the `https` and alt-text rule
    // is kept here (ADR 0061).
    yield* refuseSpecificationMedia(offering);
    if (!isSellableRule(offering)) {
      return yield* new SaleRuleInvalid({
        saleUnit: offering.saleUnit,
        quantityStep: offering.quantityStep,
        quantityMinimum: offering.quantityMinimum,
      });
    }
    return offering;
  });

/**
 * The stored record a save names, or none when it is new. Only an absent row
 * makes it new: a store that cannot be read fails the save — reading it as
 * absent would let the body's server-owned members through, which is the
 * bypass these rules exist to close.
 */
const storedRecord = <T extends ProductOffering | ProductOfferingPrice>(
  repository: EntityRepository,
  id: EntityId,
) =>
  repository.get<T>(id).pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      failure => isFailure(failure) && failure.category === 'notFound',
      () => Effect.succeed(Option.none<T>()),
    ),
  );

/** The stored offering a save names, or none when it is new. */
const storedOffering = (offering: ProductOffering, organizationId: string) =>
  Effect.gen(function* () {
    if (offering.id == null) return Option.none<ProductOffering>();
    const factory = yield* EntityRepositoryFactoryTag;
    return yield* storedRecord<ProductOffering>(
      yield* factory.for(ProductOffering, { organizationId }),
      offering.id,
    );
  });

/**
 * A price is for one, a hundred or a thousand whole units (ADR 0082 §5);
 * anything else is refused before it is stored.
 */
export const refuseUnknownPricePer = (price: ProductOfferingPrice) =>
  isPricePer(price.pricePer)
    ? Effect.succeed(price)
    : Effect.fail(new PricePerInvalid({ pricePer: Number(price.pricePer) }));

/**
 * What every generic save of a price does before it is written: refuse an
 * unknown `pricePer`, carry the **stored** tiers across — only
 * `set-price-tiers` writes them, whatever the body said — and check them
 * against the amount and `pricePer` being saved, so lowering the base price
 * to or below a tier is refused `priceTiersInvalid` rather than leaving a
 * tier that costs more than no tier (ADR 0082 §8).
 */
export const preparePrice = (
  price: ProductOfferingPrice,
  organizationId: string,
) =>
  Effect.gen(function* () {
    yield* refuseUnknownPricePer(price);
    const factory = yield* EntityRepositoryFactoryTag;
    const scope = { organizationId };
    const stored =
      price.id == null
        ? Option.none<ProductOfferingPrice>()
        : yield* storedRecord<ProductOfferingPrice>(
            yield* factory.for(ProductOfferingPrice, scope),
            price.id,
          );
    price.tiers = Option.isSome(stored) ? stored.value.tiers : undefined;
    if (price.tiers === undefined) return price;
    const offerings = yield* factory.for(ProductOffering, scope);
    const offering = yield* offerings.get<ProductOffering>(price.offeringId);
    const refused = priceTiersRefusal(price.tiers, price, offering);
    return refused === undefined ? price : yield* refused;
  });

export type RebuildOutcome =
  'announced' | 'revived' | 'alreadyAnnounced' | 'unannounceable' | 'unstamped';

export type RebuildReport = Record<RebuildOutcome, number>;

/**
 * Re-announce one organization's published offerings (ADR 0050), each **at
 * its own `statusChangedAt`** — never `now`, which would make the walk's
 * event a new publication rather than a redelivery and overwrite the
 * projection's ordering stamp.
 */
export const rebuildPublications = (input: {
  readonly organizationId: string;
  readonly source: string;
}) =>
  Effect.gen(function* () {
    const factory = yield* EntityRepositoryFactoryTag;
    const catalog = yield* OfferingCatalogTag;
    const offerings = yield* factory.for(ProductOffering, {
      organizationId: input.organizationId,
    });
    const report: RebuildReport = {
      announced: 0,
      revived: 0,
      alreadyAnnounced: 0,
      unannounceable: 0,
      unstamped: 0,
    };

    for (let page = 1; ; page += 1) {
      const { items } = yield* offerings.load<ProductOffering>({
        filtering: [{ property: 'status', operator: 'eq', value: 'published' }],
        sorting: [{ 0: { property: 'id', type: 'asc' } }],
        page,
        pageSize: REBUILD_PAGE_SIZE,
      });

      for (const offering of items) {
        const at = offering.statusChangedAt;
        if (at === undefined) {
          report.unstamped += 1;
          continue;
        }
        const decision = yield* decide({
          organizationId: input.organizationId,
          id: offering.id,
          transition: 'publish',
          source: input.source,
          at,
          restating: true,
        }).pipe(
          // No `IllegalOfferingTransition`: the walk reads only published
          // offerings, and `published → published` is legal (ADR 0047). A
          // check publication makes again — a kit whose component was taken
          // down, a base no longer counted, tiers its unit no longer sells —
          // refuses one offering, and must not stop the walk for every
          // offering after it: that one is left unannounced and counted.
          Effect.catchTags({
            OfferingHasNoPrice: () => Effect.succeed(undefined),
            OfferingHasNoSpecification: () => Effect.succeed(undefined),
            KitInvalid: () => Effect.succeed(undefined),
            StockSourceInvalid: () => Effect.succeed(undefined),
            PriceTiersInvalid: () => Effect.succeed(undefined),
          }),
        );
        if (decision === undefined) {
          report.unannounceable += 1;
          continue;
        }
        report[
          yield* catalog.reannounce(input.organizationId, decision.event)
        ] += 1;
      }

      if (items.length < REBUILD_PAGE_SIZE) break;
    }

    return report;
  });

/** What one walk over every organization's store did. */
export interface RebuildWalk {
  readonly rebuilt: ReadonlyArray<{
    readonly organizationId: string;
    readonly report: RebuildReport;
  }>;
  readonly failed: ReadonlyArray<{
    readonly organizationId: string;
    readonly failure: unknown;
  }>;
}

/**
 * The walk over every organization's store. One organization's failure is
 * **reported** and the walk goes on; a directory that cannot be read fails the
 * walk. The slice shell that forks it logs both and never lets either fail the
 * boot — the storefront stays empty and says why (ADR 0064).
 */
export const rebuildEveryPublication = (source: string) =>
  Effect.gen(function* () {
    const directory = yield* TenantDirectoryTag;
    const rebuilt: Array<RebuildWalk['rebuilt'][number]> = [];
    const failed: Array<RebuildWalk['failed'][number]> = [];
    for (const { organizationId } of yield* directory.list()) {
      yield* rebuildPublications({ organizationId, source }).pipe(
        Effect.match({
          onFailure: failure => {
            failed.push({ organizationId, failure });
          },
          onSuccess: report => {
            rebuilt.push({ organizationId, report });
          },
        }),
      );
    }
    return { rebuilt, failed } as RebuildWalk;
  });
