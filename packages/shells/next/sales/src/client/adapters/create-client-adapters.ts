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
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import {
  Customer,
  CustomerImport,
  SalesChannel,
} from '@r10c/business-ts-sales-management';
import { Context } from 'effect';

import type { CustomerStatement, SalesAdapters } from '../client-types';
import { makeCustomerImportPort } from './customer-import-port';

/**
 * Where every adapter below resolves its URL, bound when each is built — the
 * host's `/api/config`, so the lookup is same-origin and carries the session.
 */
const configuration = new ConfigurationClientRestClient();

/**
 * The two backends this shell reads, as **symbolic domain keys** rather than
 * addresses.
 *
 * The host rewrites each to its own same-origin proxy path before the browser
 * sees the configuration, which keeps real backend addresses out of the bundle
 * and carries the httpOnly cookie upstream — a cross-origin call would answer
 * `401`.
 *
 * ⚠️ **Two keys, because the till reads a store this slice does not own.** The
 * channels come from sales-service; the offerings a seller picks come from the
 * published projection marketplace-service owns, which is the same record the
 * storefront charges a buyer against. Reading the vendor's *tenant* catalog
 * instead would let a counter sell at a price no buyer was ever shown, and
 * would need a second price-selection rule nobody has written
 * ([ADR 0056](../../../../../docs/adr/0056-the-counter-sale-is-the-checkout-saga.md)).
 *
 * Plain REST: a channel has no server-assigned member anyone waits for.
 */
const SALES_SERVICE: BuildEntityRestOptions = {
  configuration,
  uriConfig: {
    key: 'sales-service-domain.[entity]',
    group: 'uri',
    extractionMode: 'compose',
  },
};

const MARKETPLACE_SERVICE: BuildEntityRestOptions = {
  configuration,
  uriConfig: {
    key: 'marketplace-service-domain.[entity]',
    group: 'uri',
    extractionMode: 'compose',
  },
};

/**
 * Builds the CRUD adapter set for one entity, backed by REST, under the shared
 * {@link EntityRepositoryTag}. Each page merges only the entity context it
 * needs, so the single tag never collides at the point of use.
 */
function createRestRepositoryContext<TEntity extends Entity>(
  entityConstructor: EntityConstructor<TEntity>,
  options: BuildEntityRestOptions,
) {
  return Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(entityConstructor, options),
    load: buildEntityRestAdapterLoad(entityConstructor, options),
    save: buildEntityRestAdapterSave(entityConstructor, options),
    delete: buildEntityRestAdapterDelete(entityConstructor, options),
  });
}

const salesChannelRest = createRestRepositoryContext(
  SalesChannel,
  SALES_SERVICE,
);

/**
 * ⚠️ Read-only in practice: marketplace-service serves no write route for the
 * projection, which is written by the publication consumer. The adapter set is
 * the transport rather than the permission, and the served descriptor is what
 * withholds a Save.
 */
const publishedOfferingRest = createRestRepositoryContext(
  PublishedOffering,
  MARKETPLACE_SERVICE,
);

/**
 * The learned companions, through the host's marketplace proxy like the
 * projection above. Read anonymously upstream, like the projection: the till
 * learns nothing the storefront does not show.
 */
const companionsOf = (offeringId: string): Promise<readonly string[]> =>
  fetch(`/api/marketplace/purchase-affinity/${encodeURIComponent(offeringId)}`)
    .then(async response => {
      if (!response.ok) return [];
      const body = (await response.json()) as { readonly items?: unknown };
      return Array.isArray(body.items)
        ? body.items.filter((id): id is string => typeof id === 'string')
        : [];
    })
    .catch(() => []);

/**
 * The served affordance document, through the host's same-origin proxy, which
 * carries the session cookie upstream so the descriptor is filtered by the
 * verified principal (ADR 0026).
 */
const metadata = makeEntityMetadataSource({
  url: name => `/api/sales/${name}/$metadata`,
});

/**
 * The writers the generated forms save and delete through. Each answers both
 * settle modes (ADR 0073): a write that commits in one unit returns the entity,
 * one the server hands to a flow returns a pending flow the form waits on. The
 * server picks; the screen never branches on a status.
 */
const salesChannelWriter = buildEntityRestAdapterWrite(
  SalesChannel,
  SALES_SERVICE,
);

const customerRest = createRestRepositoryContext(Customer, SALES_SERVICE);
const customerWriter = buildEntityRestAdapterWrite(Customer, SALES_SERVICE);
/** The customer's verbs — prices, credit limit, a payment on account. */
const customerUseCases = makeEntityRestUseCaseRunner(Customer, SALES_SERVICE);

/** One customer's statement, through the host's sales proxy. */
const statementOf = (
  customerId: string,
): Promise<CustomerStatement | undefined> =>
  fetch(`/api/sales/customer/${encodeURIComponent(customerId)}/statement`)
    .then(async response =>
      response.ok ? ((await response.json()) as CustomerStatement) : undefined,
    )
    .catch(() => undefined);

/** What each customer import did — read-only, written by its verb alone. */
const customerImportRest = createRestRepositoryContext(
  CustomerImport,
  SALES_SERVICE,
);

export function createClientAdapters(): SalesAdapters {
  return {
    salesChannelWriter,
    salesChannelRest,
    publishedOfferingRest,
    companionsOf,
    metadata,
    customerRest,
    customerWriter,
    customerUseCases,
    statementOf,
    customerImportRest,
    customerImport: makeCustomerImportPort(),
  };
}
