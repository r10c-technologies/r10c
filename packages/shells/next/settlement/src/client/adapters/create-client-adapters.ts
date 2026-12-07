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
  Agreement,
  CommissionEntry,
  SettlementRun,
  type VendorBalance,
  VendorPayout,
} from '@r10c/business-ts-settlement-management';
import { Context } from 'effect';

import type { SettlementAdapters } from '../client-types';

/**
 * Where every adapter below resolves its URL, bound when each is built — the
 * host's `/api/config`, so the lookup is same-origin and carries the session.
 */
const configuration = new ConfigurationClientRestClient();

/**
 * The one backend this shell reads, as a **symbolic domain key** rather than an
 * address.
 *
 * The host rewrites it to its own same-origin proxy path before the browser sees
 * the configuration, which is what keeps a real backend address out of the
 * bundle and what carries the httpOnly cookie upstream — a cross-origin call
 * would answer `401`.
 *
 * Plain REST: this slice's own writes are folds rather than requests, and an
 * agreement is edited in a form that wants its answer.
 */
const SETTLEMENT_SERVICE: BuildEntityRestOptions = {
  configuration,
  uriConfig: {
    key: 'settlement-service-domain.[entity]',
    group: 'uri',
    extractionMode: 'compose',
  },
};

/**
 * Builds the full CRUD adapter set for one entity, backed by REST, under the
 * shared {@link EntityRepositoryTag}. Each page merges only the entity context
 * it needs, so the single tag never collides at the point of use.
 *
 * ⚠️ `save` and `delete` are built for all four even though only `Agreement`
 * has a save route and none has a delete. The adapter set is the transport, not
 * the permission: what withholds Save is the *served* descriptor, which reports
 * the caller's real affordances — and for an admin that is `read` even on the
 * agreement, because writing one is an operator act. Omitting the adapters
 * instead would move that decision into the browser, where it would be a second
 * answer to a question the service already answers.
 */
function createRestRepositoryContext<TEntity extends Entity>(
  entityConstructor: EntityConstructor<TEntity>,
) {
  return Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(entityConstructor, SETTLEMENT_SERVICE),
    load: buildEntityRestAdapterLoad(entityConstructor, SETTLEMENT_SERVICE),
    save: buildEntityRestAdapterSave(entityConstructor, SETTLEMENT_SERVICE),
    delete: buildEntityRestAdapterDelete(entityConstructor, SETTLEMENT_SERVICE),
  });
}

const agreementRest = createRestRepositoryContext(Agreement);
const commissionEntryRest = createRestRepositoryContext(CommissionEntry);
const settlementRunRest = createRestRepositoryContext(SettlementRun);
const vendorPayoutRest = createRestRepositoryContext(VendorPayout);
const vendorPayoutUseCases = makeEntityRestUseCaseRunner(
  VendorPayout,
  SETTLEMENT_SERVICE,
);

/**
 * Where each screen reads this caller's affordances (ADR 0026).
 *
 * The **proxy** path, not the service's own: the browser reaches settlement
 * through the host's same-origin proxy, which is what carries the httpOnly
 * session cookie upstream. Aimed at the backend directly it would answer `401`,
 * and every screen would fall back to its pre-descriptor behaviour — offering
 * Save on records no role may write.
 */
const metadata = makeEntityMetadataSource({
  url: name => `/api/settlement/${name}/$metadata`,
});

/**
 * The writers the generated forms save and delete through. Each answers both
 * settle modes (ADR 0073): a write that commits in one unit returns the entity,
 * one the server hands to a flow returns a pending flow the form waits on. The
 * server picks; the screen never branches on a status.
 */
const agreementWriter = buildEntityRestAdapterWrite(
  Agreement,
  SETTLEMENT_SERVICE,
);

/**
 * The caller's balance (#562), through the same proxy as the metadata: it is
 * not an entity, so no repository reads it. A non-`2xx` answer rejects, so the
 * tile showing it says it failed rather than showing nothing owed.
 */
export const readVendorBalance = async (
  fetcher: typeof fetch = fetch,
): Promise<VendorBalance> => {
  const response = await fetcher('/api/settlement/vendor-balance', {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`vendor-balance answered ${response.status}`);
  }
  return (await response.json()) as VendorBalance;
};

export function createClientAdapters(): SettlementAdapters {
  return {
    agreementWriter,
    agreementRest,
    commissionEntryRest,
    settlementRunRest,
    vendorPayoutRest,
    vendorPayoutUseCases,
    metadata,
    vendorBalance: () => readVendorBalance(),
  };
}
