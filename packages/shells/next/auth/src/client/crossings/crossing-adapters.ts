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
import { Crossing } from '@r10c/business-ts-authn';
import { Context } from 'effect';

/** This host's own `/api/crossing` proxy to auth-service (ADR 0012). */
const configuration = new ConfigurationClientInMemory({
  uri: [{ key: 'crossing', value: '/api/crossing' }],
});

const OPTIONS = {
  configuration,
  uriConfig: { key: '[entity]', group: 'uri' },
} as const;

/** The transports the crossings list talks through. */
export interface CrossingAdapters {
  /**
   * List and read. The set is the transport, not the permission: the served
   * descriptor offers no Save and no Delete — a crossing is opened and ended
   * by its verbs, through the route that sets the session's cookies.
   */
  readonly crossingRest: Context.Context<EntityRepositoryTag>;
  readonly crossingUseCases: EntityUseCaseRunner;
  readonly metadata: EntityMetadataSource;
}

const ADAPTERS: CrossingAdapters = {
  crossingRest: Context.make(EntityRepositoryTag, {
    get: buildEntityRestAdapterGet(Crossing, OPTIONS),
    load: buildEntityRestAdapterLoad(Crossing, OPTIONS),
    save: buildEntityRestAdapterSave(Crossing, OPTIONS),
    delete: buildEntityRestAdapterDelete(Crossing, OPTIONS),
  }),
  crossingUseCases: makeEntityRestUseCaseRunner(Crossing, OPTIONS),
  metadata: makeEntityMetadataSource({
    url: name => `/api/${name}/$metadata`,
  }),
};

/** Stateless, so one object at module scope keeps every memo stable. */
export const useCrossingAdapters = (): CrossingAdapters => ADAPTERS;
