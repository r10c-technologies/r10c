import { EntityRepositoryTag } from '@entifix/business';
import { Entity, EntityConstructor } from '@entifix/core';
import {
  buildEntityRestAdapterDelete,
  buildEntityRestAdapterGet,
  buildEntityRestAdapterLoad,
  buildEntityRestAdapterSave,
  buildEntityRestAdapterWrite,
  BuildEntityRestOptions,
  ConfigurationClientRestClient,
  makeEntityMetadataSource,
  makeEntityRestUseCaseRunner,
} from '@entifix/rest';
import {
  DeviceModel,
  DictionaryTerm,
  ProductBrand,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import {
  OfferingHold,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import { PublishedVendor } from '@r10c/business-ts-marketplace-vendor';
import {
  CatalogImport,
  ProductOffering,
  ProductOfferingPrice,
  ProductSpecification,
} from '@r10c/business-ts-product-configuration-management';
import { Context } from 'effect';

import type { MarketplaceAdminAdapters } from '../client-types';
import { makeCatalogImportPort } from './catalog-import-port';

/**
 * Where every adapter below resolves its URL, bound when each is built — the
 * host's `/api/config`, so the lookup is same-origin and carries the session.
 */
const configuration = new ConfigurationClientRestClient();

const restOptionsFor = (domainKey: string): BuildEntityRestOptions => ({
  configuration,
  uriConfig: {
    key: `${domainKey}.[entity]`,
    group: 'uri',
    extractionMode: 'compose',
  },
});

/**
 * The two backends this shell reads, and which store each one owns.
 *
 * They were one until ADR 0022. `ProductSpecification` is tenant-plane and
 * marketplace-admin-service writes it; `ProductBrand` and `ProductCategory` are
 * the platform-plane vocabulary a marketplace has to *merge*, so they moved to
 * `catalog-reference` in marketplace-service. Pointing both at one domain key is
 * how the brand and category pages ended up requesting routes that no longer
 * existed — the host rewrites each key to its own same-origin proxy.
 */
/** marketplace-admin-service: a vendor's specifications, offerings and prices. */
const CATALOG_SERVICE = restOptionsFor('marketplace-admin-service-domain');

const REFERENCE_SERVICE = restOptionsFor('marketplace-service-domain');

/**
 * Builds the full CRUD adapter set for one entity, backed by REST, under the
 * shared {@link EntityRepositoryTag}. Each page merges only the entity context
 * it needs, so the single tag never collides at the point of use. Link
 * resolution is composed per page from these same adapters — see
 * `createEntityLinkResolver`.
 */
function createRestRepositoryContext<TEntity extends Entity>(
  entityConstructor: EntityConstructor<TEntity>,
  restOptions: BuildEntityRestOptions,
) {
  return Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(entityConstructor, restOptions),
    load: buildEntityRestAdapterLoad(entityConstructor, restOptions),
    save: buildEntityRestAdapterSave(entityConstructor, restOptions),
    delete: buildEntityRestAdapterDelete(entityConstructor, restOptions),
  });
}

const productCategoryRest = createRestRepositoryContext(
  ProductCategory,
  REFERENCE_SERVICE,
);
const deviceModelRest = createRestRepositoryContext(
  DeviceModel,
  REFERENCE_SERVICE,
);
/** The characteristic dictionary (ADR 0014), operator vocabulary. */
const dictionaryTermRest = createRestRepositoryContext(
  DictionaryTerm,
  REFERENCE_SERVICE,
);
const productBrandRest = createRestRepositoryContext(
  ProductBrand,
  REFERENCE_SERVICE,
);
/**
 * The sellers' names, read from marketplace-service's `published-vendor`
 * projection (ADR 0061) through the same `/api/marketplace` proxy as the
 * vocabulary. Read-only and public: it is what turns a `vendorId` into a name
 * on every back-office list, for an operator and a vendor alike, without the
 * control-plane `Organization` read ADR 0007 withholds from a vendor.
 */
const publishedVendorRest = createRestRepositoryContext(
  PublishedVendor,
  REFERENCE_SERVICE,
);
/** The operator's holds on published offerings (ADR 0099). */
const offeringHoldRest = createRestRepositoryContext(
  OfferingHold,
  REFERENCE_SERVICE,
);
/** The storefront's listing, which a hold's picker names an offering from. */
const publishedOfferingRest = createRestRepositoryContext(
  PublishedOffering,
  REFERENCE_SERVICE,
);
const offeringHoldWriter = buildEntityRestAdapterWrite(
  OfferingHold,
  REFERENCE_SERVICE,
);
/** A hold's one verb: `release`. */
const offeringHoldUseCases = makeEntityRestUseCaseRunner(
  OfferingHold,
  REFERENCE_SERVICE,
);
const productRest = createRestRepositoryContext(
  ProductSpecification,
  CATALOG_SERVICE,
);
const productOfferingRest = createRestRepositoryContext(
  ProductOffering,
  CATALOG_SERVICE,
);
const productOfferingPriceRest = createRestRepositoryContext(
  ProductOfferingPrice,
  CATALOG_SERVICE,
);

/**
 * The reference vocabulary's affordances and bulk verbs, both through the
 * host's own `/api/marketplace` proxy.
 *
 * A hand-written path rather than the adapters' config-driven `compose` mode,
 * for the same reason the auth shell writes one: these are not entity CRUD
 * calls, so they do not go through `buildEntityRestAdapter*` and there is no
 * `uri` group for them to compose from. The proxy is what keeps a real backend
 * address out of the browser, and what carries the httpOnly cookie upstream —
 * a cross-origin call would answer `401`.
 */
const referenceMetadata = makeEntityMetadataSource({
  url: name => `/api/marketplace/${name}/$metadata`,
});

/**
 * The catalog service's own affordances and entity-bound verbs, through the
 * host's `/api/admin` proxy.
 *
 * The tenant-plane sibling of {@link referenceMetadata}, and a separate
 * constant because the two services sit behind two different proxies — the same
 * split ADR 0022 forced on the adapters one file over.
 */
const catalogMetadata = makeEntityMetadataSource({
  url: name => `/api/admin/${name}/$metadata`,
});

/**
 * Each entity's verbs, through the same proxy and `uri` composition as its
 * adapters: a record's verb is `POST <entity>/:id/<key>` and a collection's
 * `POST <entity>/<key>`, the paths the service derives from each
 * `@useCase()`, and a refusal arrives decoded from its problem body.
 */
const deviceModelUseCases = makeEntityRestUseCaseRunner(
  DeviceModel,
  REFERENCE_SERVICE,
);
const productBrandUseCases = makeEntityRestUseCaseRunner(
  ProductBrand,
  REFERENCE_SERVICE,
);
const productCategoryUseCases = makeEntityRestUseCaseRunner(
  ProductCategory,
  REFERENCE_SERVICE,
);
const productOfferingUseCases = makeEntityRestUseCaseRunner(
  ProductOffering,
  CATALOG_SERVICE,
);
/** A price's volume tiers (ADR 0082 §8). */
const productOfferingPriceUseCases = makeEntityRestUseCaseRunner(
  ProductOfferingPrice,
  CATALOG_SERVICE,
);
/** A product version's four lifecycle verbs (ADR 0079 §1). */
const productUseCases = makeEntityRestUseCaseRunner(
  ProductSpecification,
  CATALOG_SERVICE,
);

/**
 * The writers the generated forms save and delete through. Each answers both
 * settle modes (ADR 0073): a write that commits in one unit returns the entity,
 * one the server hands to a flow returns a pending flow the form waits on. The
 * server picks; the screen never branches on a status.
 */
const deviceModelWriter = buildEntityRestAdapterWrite(
  DeviceModel,
  REFERENCE_SERVICE,
);
const dictionaryTermWriter = buildEntityRestAdapterWrite(
  DictionaryTerm,
  REFERENCE_SERVICE,
);
const productBrandWriter = buildEntityRestAdapterWrite(
  ProductBrand,
  REFERENCE_SERVICE,
);
const productCategoryWriter = buildEntityRestAdapterWrite(
  ProductCategory,
  REFERENCE_SERVICE,
);
const productWriter = buildEntityRestAdapterWrite(
  ProductSpecification,
  CATALOG_SERVICE,
);
const productOfferingWriter = buildEntityRestAdapterWrite(
  ProductOffering,
  CATALOG_SERVICE,
);
const productOfferingPriceWriter = buildEntityRestAdapterWrite(
  ProductOfferingPrice,
  CATALOG_SERVICE,
);

/** What each catalog import did, read-only (ADR 0084). */
const catalogImportRest = createRestRepositoryContext(
  CatalogImport,
  CATALOG_SERVICE,
);

const catalogImport = makeCatalogImportPort({
  brands: productBrandRest,
  categories: productCategoryRest,
  deviceModels: deviceModelRest,
  terms: dictionaryTermRest,
});

export function createClientAdapters(): MarketplaceAdminAdapters {
  return {
    deviceModelWriter,
    dictionaryTermWriter,
    productBrandWriter,
    productCategoryWriter,
    productWriter,
    productOfferingWriter,
    productOfferingPriceWriter,
    productCategoryRest,
    deviceModelRest,
    dictionaryTermRest,
    productBrandRest,
    productRest,
    productOfferingRest,
    productOfferingPriceRest,
    catalogImportRest,
    catalogImport,
    publishedVendorRest,
    offeringHoldRest,
    publishedOfferingRest,
    offeringHoldWriter,
    offeringHoldUseCases,
    referenceMetadata,
    catalogMetadata,
    deviceModelUseCases,
    productBrandUseCases,
    productCategoryUseCases,
    productOfferingUseCases,
    productOfferingPriceUseCases,
    productUseCases,
  };
}
