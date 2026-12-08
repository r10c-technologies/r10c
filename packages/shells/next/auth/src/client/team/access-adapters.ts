import { EntityRepositoryTag } from '@entifix/business';
import {
  ConfigurationClientInMemory,
  type EntityConstructor,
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
import { Membership, Role } from '@r10c/business-ts-access-management';
import { Context } from 'effect';

/** This host's own `/api/role` and `/api/membership` proxies to auth-service (ADR 0098). */
const OPTIONS = {
  configuration: new ConfigurationClientInMemory({
    uri: [
      { key: 'role', value: '/api/role' },
      { key: 'membership', value: '/api/membership' },
    ],
  }),
  uriConfig: { key: '[entity]', group: 'uri' },
} as const;

/** The transports one of the team screens talks through. */
export interface AccessAdapters {
  readonly rest: Context.Context<EntityRepositoryTag>;
  readonly useCases: EntityUseCaseRunner;
  readonly metadata: EntityMetadataSource;
}

const adaptersFor = (entity: EntityConstructor<Role | Membership>) => ({
  rest: Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(entity, OPTIONS),
    load: buildEntityRestAdapterLoad(entity, OPTIONS),
    save: buildEntityRestAdapterSave(entity, OPTIONS),
    delete: buildEntityRestAdapterDelete(entity, OPTIONS),
  }),
  useCases: makeEntityRestUseCaseRunner(entity, OPTIONS),
  metadata: makeEntityMetadataSource({ url: name => `/api/${name}/$metadata` }),
});

/** Stateless, so one object per entity at module scope keeps every memo stable. */
const ROLE_ADAPTERS: AccessAdapters = adaptersFor(Role);
const MEMBERSHIP_ADAPTERS: AccessAdapters = adaptersFor(Membership);

export const useRoleAdapters = (): AccessAdapters => ROLE_ADAPTERS;
export const useMembershipAdapters = (): AccessAdapters => MEMBERSHIP_ADAPTERS;
