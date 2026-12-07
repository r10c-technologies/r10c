import { EntityRepositoryTag } from '@entifix/business';
import {
  ConfigurationClientInMemory,
  type EntityMetadataSource,
  type EntityUseCaseRunner,
} from '@entifix/core';
import {
  buildEntityRestAdapterDelete,
  buildEntityRestAdapterGet,
  buildEntityRestAdapterLoad,
  buildEntityRestAdapterSave,
  makeEntityMetadataSource,
  makeEntityRestUseCaseRunner,
} from '@entifix/rest';
import { Organization } from '@r10c/business-ts-party-management';
import { Context } from 'effect';

/**
 * Where an organization lives, as the browser reaches it: this host's own
 * `/api/organization` proxy to auth-service, which carries the session cookie
 * upstream. Stated here rather than looked up, as every route this shell
 * proxies is — auth-service is the one backend the back office reaches without
 * a `-domain` configuration row, because the sign-in itself goes through it.
 */
const configuration = new ConfigurationClientInMemory({
  uri: [{ key: 'organization', value: '/api/organization' }],
});

const OPTIONS = {
  configuration,
  uriConfig: { key: '[entity]', group: 'uri' },
} as const;

/** The transports the Organizaciones screens talk through. */
export interface OrganizationAdapters {
  /**
   * List and read. The set is the transport, not the permission: the served
   * descriptor offers no Save and no Delete, because every change is a verb.
   */
  readonly organizationRest: Context.Context<EntityRepositoryTag>;
  /** The lifecycle verbs, `POST /api/organization/:id/<verb>`. */
  readonly organizationUseCases: EntityUseCaseRunner;
  readonly metadata: EntityMetadataSource;
}

const ADAPTERS: OrganizationAdapters = {
  organizationRest: Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(Organization, OPTIONS),
    load: buildEntityRestAdapterLoad(Organization, OPTIONS),
    save: buildEntityRestAdapterSave(Organization, OPTIONS),
    delete: buildEntityRestAdapterDelete(Organization, OPTIONS),
  }),
  organizationUseCases: makeEntityRestUseCaseRunner(Organization, OPTIONS),
  metadata: makeEntityMetadataSource({
    url: name => `/api/${name}/$metadata`,
  }),
};

/**
 * Built once at module scope and handed out as is: the adapters hold no
 * state, so a hook returning the same object keeps every memo below stable.
 */
export const useOrganizationAdapters = (): OrganizationAdapters => ADAPTERS;
