import { NotFound, Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import { isDuplicateKey } from '@entifix/mongo/transactions';
import {
  CrossingAlreadyOpen,
  type CrossingEnding,
  type CrossingOpening,
  CrossingStoreTag,
  type OpenCrossing,
} from '@r10c/business-ts-authn';
import { isClosedOrganization } from '@r10c/business-ts-party-contracts';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

import {
  ENTITLEMENT_COLLECTION,
  ORGANIZATION_COLLECTION,
} from './organization-announcements.js';
import { entitledDomainsOf } from './organization-entitlement.js';

/** Where operator crossings are recorded (ADR 0012), in the `auth` store. */
export const CROSSING_COLLECTION = 'crossing';

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/** How many crossings a suspension or a sweep ends at once. */
const ENDS_AT_ONCE = 8;

const tryStore = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: storeUnavailable });

/** The crossing an ended row was, as a suspension or an operator sees it. */
const openCrossingOf = (
  row: Readonly<Record<string, unknown>>,
): OpenCrossing =>
  typeof row['sessionId'] === 'string'
    ? { id: String(row['id']), sessionId: row['sessionId'] }
    : { id: String(row['id']) };

const ended = (endedBy: CrossingEnding, at: Date) => ({
  $set: { status: 'ended', endedBy, endedAt: at },
});

/**
 * Indexes the crossing reads need: by id, by shop for a shop's access log
 * and a suspension's sweep, by operator, and the open ones by their end for
 * the expiry sweep. Idempotent; run at boot.
 */
export const ensureCrossingIndexes = (db: Db) =>
  tryStore(async () => {
    const crossings = db.collection(CROSSING_COLLECTION);
    await Promise.all([
      crossings.createIndex({ id: 1 }, { unique: true }),
      // The claim: one crossing per operator session (ADR 0012).
      crossings.createIndex({ fromSessionId: 1 }, { unique: true }),
      crossings.createIndex({ organizationId: 1, startedAt: -1 }),
      crossings.createIndex({ operatorUserId: 1, startedAt: -1 }),
      crossings.createIndex({ status: 1, endsAt: 1 }),
    ]);
  });

/**
 * The crossing store over the `auth` store (ADR 0012). Every end is one
 * conditional `findOneAndUpdate` on `status: 'open'`, so an operator leaving,
 * the sweep and a suspension racing leave exactly one stamp.
 *
 * ⚠️ The session id is written beside the record and read back only to end
 * that session: the entity declares no such member, so no read serves it.
 */
export const makeMongoCrossingStore = (db: Db): CrossingStoreTag['Service'] => {
  const crossings = () => db.collection(CROSSING_COLLECTION);

  const endOne = (crossingId: string, endedBy: CrossingEnding, at: Date) =>
    tryStore(() =>
      crossings().findOneAndUpdate(
        { id: crossingId, status: 'open' },
        ended(endedBy, at),
      ),
    ).pipe(Effect.map(row => (row === null ? undefined : openCrossingOf(row))));

  return {
    standing: organizationId =>
      Effect.gen(function* () {
        const [shop, entitlement] = yield* Effect.all(
          [
            tryStore(() =>
              db
                .collection(ORGANIZATION_COLLECTION)
                .findOne({ id: organizationId }),
            ),
            tryStore(() =>
              db.collection(ENTITLEMENT_COLLECTION).findOne({ organizationId }),
            ),
          ],
          { concurrency: 'unbounded' },
        );
        if (shop === null) {
          return yield* Effect.fail(new NotFound({ entity: 'organization' }));
        }
        return {
          open: !isClosedOrganization(shop['status']),
          entitlements: entitledDomainsOf(entitlement),
        };
      }),

    record: (opening: CrossingOpening) =>
      Effect.tryPromise({
        try: () => crossings().insertOne({ ...opening, status: 'open' }),
        catch: error =>
          isDuplicateKey(error)
            ? new CrossingAlreadyOpen()
            : storeUnavailable(),
      }).pipe(Effect.asVoid),

    attach: (crossingId, sessionId) =>
      tryStore(() =>
        crossings().updateOne({ id: crossingId }, { $set: { sessionId } }),
      ).pipe(Effect.asVoid),

    end: endOne,

    isLive: (crossingId, now) =>
      Effect.gen(function* () {
        const row = yield* tryStore(() =>
          crossings().findOne({
            id: crossingId,
            status: 'open',
            endsAt: { $gt: now },
          }),
        );
        if (row === null) return false;
        const shop = yield* tryStore(() =>
          db
            .collection(ORGANIZATION_COLLECTION)
            .findOne({ id: row['organizationId'] }),
        );
        return shop !== null && !isClosedOrganization(shop['status']);
      }),

    endInto: (organizationId, endedBy, at) =>
      Effect.gen(function* () {
        const open = yield* tryStore(() =>
          crossings()
            .find(
              { organizationId, status: 'open' },
              { projection: { _id: 0, id: 1 } },
            )
            .toArray(),
        );
        // Each end is its own conditional write, so each reports whether
        // this call is the one that ended it.
        const results = yield* Effect.forEach(
          open,
          row => endOne(String(row['id']), endedBy, at),
          { concurrency: ENDS_AT_ONCE },
        );
        return results.filter(
          (crossing): crossing is OpenCrossing => crossing !== undefined,
        );
      }),

    expireDue: now =>
      Effect.gen(function* () {
        const due = yield* tryStore(() =>
          crossings()
            .find(
              { status: 'open', endsAt: { $lte: now } },
              { projection: { _id: 0, id: 1, endsAt: 1 } },
            )
            .toArray(),
        );
        // Each is stamped ended at its own `endsAt`, not at the sweep's now.
        const results = yield* Effect.forEach(
          due,
          row => endOne(String(row['id']), 'expiry', row['endsAt'] as Date),
          { concurrency: ENDS_AT_ONCE },
        );
        return results.filter(crossing => crossing !== undefined).length;
      }),
  };
};

/** The crossing store over the `auth` store (ADR 0012). */
export const MongoCrossingStoreLayer = Layer.effect(
  CrossingStoreTag,
  Effect.map(MongoDatabaseTag, makeMongoCrossingStore),
);
