import { MongoDatabaseTag } from '@entifix/mongo';
import { OrganizationEntitlementTag } from '@r10c/business-ts-access-management';
import { Effect, Exit } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  entitledDomainsOf,
  MongoOrganizationEntitlementLayer,
} from './organization-entitlement.js';

/** The one call the read makes: `findOne` on the entitlement collection. */
const dbWith = (findOne: (filter: unknown) => Promise<unknown>): Db =>
  ({
    collection: (name: string) => {
      expect(name).toBe('entitlement');
      return { findOne };
    },
  }) as unknown as Db;

const read = (db: Db, organizationId: string) =>
  Effect.runPromiseExit(
    Effect.gen(function* () {
      const entitlement = yield* OrganizationEntitlementTag;
      return yield* entitlement.domainsOf(organizationId);
    }).pipe(
      Effect.provide(MongoOrganizationEntitlementLayer),
      Effect.provideService(MongoDatabaseTag, db),
    ),
  );

describe('the live entitlement read (ADR 0096)', () => {
  it('answers the domains the organization’s row lists', async () => {
    const db = dbWith(filter =>
      Promise.resolve(
        (filter as { organizationId: string }).organizationId === 'org-1'
          ? { organizationId: 'org-1', domains: ['stock-management'] }
          : null,
      ),
    );

    expect(await read(db, 'org-1')).toEqual(Exit.succeed(['stock-management']));
    expect(await read(db, 'org-2')).toEqual(Exit.succeed([]));
  });

  it('fails as the store being unavailable when the read throws', async () => {
    const exit = await read(
      dbWith(() => Promise.reject(new Error('down'))),
      'org-1',
    );

    expect(Exit.isFailure(exit)).toBe(true);
  });

  it('reads a malformed row as provisioned for nothing', () => {
    expect(entitledDomainsOf({ domains: 'stock-management' })).toEqual([]);
    expect(entitledDomainsOf({ domains: ['a', 3, null] })).toEqual(['a']);
    expect(entitledDomainsOf(undefined)).toEqual([]);
  });
});
