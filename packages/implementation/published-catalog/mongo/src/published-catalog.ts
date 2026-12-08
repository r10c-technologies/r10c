import {
  envelopeEntityName,
  NotFound,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  CATALOG_PUBLISHED,
  type CatalogPublication,
} from '@r10c/business-ts-catalog-contracts';
import {
  type CharacteristicVocabulary,
  HoldNotInForce,
  OfferingAlreadyHeld,
  OfferingHold,
  OfferingHoldsTag,
  type OfferingHoldStatus,
  OfferingNotListed,
  projectPublication,
  PublishedCatalogTag,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

export const PROJECTION_COLLECTION = envelopeEntityName(PublishedOffering);

/**
 * The latest moment each offering is known to have done anything —
 * published or come down — one document per offering, kept in both cases.
 */
export const STAMP_COLLECTION = `${PROJECTION_COLLECTION}-stamp`;

const momentOf = (stamp: { publishedAt?: unknown } | null): number =>
  // A stamp whose value did not survive a hand edit is no moment at all: the
  // epoch, so a real publication supersedes it. Comparing against a string
  // would yield `NaN`, false in every direction, and freeze the offering.
  stamp?.publishedAt instanceof Date ? stamp.publishedAt.getTime() : 0;

/**
 * What the storefront reads: the snapshot the domain projects, serialized.
 * `serializeEntity`, never a literal: it keys by `alias ?? name`, the keys the
 * repository reads back, and omits `undefined` rather than storing `null`. It
 * skips `readonly` accessors, which is why the spec asserts the document
 * against the payload's own members.
 */
const recordOf = (
  publication: CatalogPublication,
  at: Date,
  vocabulary: CharacteristicVocabulary | undefined,
  vendorSuspended: boolean,
  operatorHeld: boolean,
) =>
  serializeEntity(
    PublishedOffering,
    projectPublication(
      publication,
      at,
      vocabulary,
      vendorSuspended,
      operatorHeld,
    ),
  );

/** The operator's holds (ADR 0099), in the projection's own store. */
export const HOLD_COLLECTION = envelopeEntityName(OfferingHold);

/**
 * Set on a hold while it is in force and removed when it is released: the
 * key a partial unique index holds to one per offering, so two operators
 * holding one offering at once leave exactly one hold.
 */
const IN_FORCE_KEY = 'heldFor';

/**
 * The stamp's unique index — one ordering document per offering — and the
 * projection's seller index, which every vendor announcement's mark walks.
 */
export const ensurePublishedCatalogIndexes = (db: Db) =>
  Effect.tryPromise({
    try: () =>
      Promise.all([
        db
          .collection(STAMP_COLLECTION)
          .createIndex({ offeringId: 1 }, { unique: true }),
        db.collection(PROJECTION_COLLECTION).createIndex({ vendorId: 1 }),
      ]),
    catch: () => new Unavailable({ dependency: 'mongo' }),
  });

/**
 * The holds' indexes: one per id, one hold in force per offering — the
 * partial unique index on {@link IN_FORCE_KEY}, which the projector's write
 * also reads by — and a shop's own holds, newest first, which its offering's
 * region reads.
 */
export const ensureOfferingHoldIndexes = (db: Db) =>
  Effect.tryPromise({
    try: () =>
      Promise.all([
        db.collection(HOLD_COLLECTION).createIndex({ id: 1 }, { unique: true }),
        db.collection(HOLD_COLLECTION).createIndex(
          { [IN_FORCE_KEY]: 1 },
          {
            unique: true,
            partialFilterExpression: { [IN_FORCE_KEY]: { $exists: true } },
          },
        ),
        db.collection(HOLD_COLLECTION).createIndex({ vendorId: 1, heldAt: -1 }),
      ]),
    catch: () => new Unavailable({ dependency: 'mongo' }),
  });

/**
 * A unit of work's outcome as an Effect: a refusal the body failed with
 * aborts the unit and arrives as its reason; no claim is taken, so no
 * outcome is a duplicate.
 */
const settled = <A, E>(
  outcome:
    | { readonly _tag: 'committed'; readonly value: A }
    | { readonly _tag: 'aborted'; readonly reason: E }
    | { readonly _tag: 'duplicate' },
): Effect.Effect<A, E> =>
  outcome._tag === 'aborted'
    ? Effect.fail(outcome.reason)
    : Effect.succeed(
        (outcome as { readonly _tag: 'committed'; readonly value: A }).value,
      );

/**
 * The projector's write, **ordered on the event's own `publishedAt`** and
 * correct under concurrency (#357).
 *
 * ⚠️ **Every apply writes the stamp, whichever way it moves the record.** The
 * read, the comparison and both writes run in one transaction, and two
 * transactions only conflict when they write the *same* document. A publish
 * and an unpublish racing on a fresh offering would otherwise touch two
 * different documents — one inserting the record, the other a tombstone —
 * both commit, and the offering is resurrected with every probe green. The
 * stamp is the one document both must write, so the server aborts one with a
 * write conflict, the unit of work retries it, and the retry reads the newer
 * stamp and goes stale.
 *
 * Equal is not older: an exact redelivery re-applies, which writes the same
 * document — the idempotence the register's `natural` dedupe rests on.
 *
 * ⚠️ **Whether an operator holds the offering is read here, in the same
 * transaction** (ADR 0099), from the holds kept beside the projection, never
 * from the publication — so a republish cannot clear a hold. A hold and a
 * publication racing both write the record, so the server aborts one and the
 * retry reads what the other committed: nothing marks the record afterwards.
 */
export const MongoPublishedCatalogLayer = Layer.effect(
  PublishedCatalogTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    yield* ensurePublishedCatalogIndexes(db);

    return {
      apply: (eventName, publication, vocabulary, vendorSuspended = false) =>
        Effect.gen(function* () {
          const at = new Date(publication.publishedAt);
          const key = { offeringId: publication.offeringId };
          const fail = mongoUnitFault;

          const outcome = yield* units.run(unit =>
            Effect.tryPromise({
              try: async () => {
                const { db: handle, session } = unit.handle;
                const stamps = handle.collection(STAMP_COLLECTION);
                const records = handle.collection(PROJECTION_COLLECTION);

                const stamp = (await stamps.findOne(key, { session })) as {
                  publishedAt?: unknown;
                } | null;
                if (at.getTime() < momentOf(stamp)) return 'stale' as const;

                await stamps.replaceOne(
                  key,
                  { offeringId: publication.offeringId, publishedAt: at },
                  { upsert: true, session },
                );
                if (eventName !== CATALOG_PUBLISHED) {
                  await records.deleteOne(key, { session });
                  return 'applied' as const;
                }
                const held = await handle
                  .collection(HOLD_COLLECTION)
                  .findOne(
                    { [IN_FORCE_KEY]: publication.offeringId },
                    { session, projection: { _id: 1 } },
                  );
                await records.replaceOne(
                  key,
                  recordOf(
                    publication,
                    at,
                    vocabulary,
                    vendorSuspended,
                    held !== null,
                  ),
                  { upsert: true, session },
                );
                return 'applied' as const;
              },
              catch: fail,
            }),
          );
          return yield* settled(outcome);
        }),
      markVendor: (vendorId, suspended) =>
        Effect.tryPromise({
          try: async () => {
            await db.collection(PROJECTION_COLLECTION).updateMany(
              // Only what differs: every boot re-announces every seller, and
              // a standing unchanged writes nothing.
              { vendorId, vendorSuspended: { $ne: suspended } },
              { $set: { vendorSuspended: suspended } },
            );
          },
          catch: () => new Unavailable({ dependency: 'mongo' }),
        }),
    };
  }),
);

/** A stored hold, back as the entity the routes answer. */
const holdOf = (document: Record<string, unknown>): OfferingHold => {
  const hold = new OfferingHold(
    String(document['offeringId']),
    String(document['reason']),
  );
  hold.id = String(document['id']);
  hold.offeringName = String(document['offeringName']);
  hold.vendorId = String(document['vendorId']);
  hold.status = document['status'] as OfferingHoldStatus;
  hold.heldAt = document['heldAt'] as Date;
  hold.heldBy = String(document['heldBy']);
  hold.releasedAt = document['releasedAt'] as Date | undefined;
  hold.releasedBy = document['releasedBy'] as string | undefined;
  return hold;
};

const isDuplicateKey = (error: unknown) =>
  (error as { code?: number } | null)?.code === 11000;

/**
 * The operator's holds (ADR 0099). A hold and the projection's mark commit
 * in one transaction, so the storefront hides exactly what is held; the
 * partial unique index on {@link IN_FORCE_KEY} is what keeps one hold in
 * force per offering when two operators race.
 */
export const MongoOfferingHoldsLayer = Layer.effect(
  OfferingHoldsTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    yield* ensureOfferingHoldIndexes(db);
    const unavailable = () => new Unavailable({ dependency: 'mongo' });
    /** A refusal the body returned, failed; the hold it wrote, answered. */
    const answered = <E>(
      value: OfferingHold | E,
    ): Effect.Effect<OfferingHold, E> =>
      value instanceof OfferingHold
        ? Effect.succeed(value)
        : Effect.fail(value);

    return {
      hold: ({ offeringId, reason }, { by, at }) =>
        units
          .run(unit =>
            Effect.tryPromise({
              try: async () => {
                const { db: handle, session } = unit.handle;
                const listed = (await handle
                  .collection(PROJECTION_COLLECTION)
                  .findOne(
                    { offeringId },
                    { session, projection: { name: 1, vendorId: 1 } },
                  )) as Record<string, unknown> | null;
                if (listed === null)
                  return new OfferingNotListed({ offeringId });
                // A second hold in force is refused by the partial unique
                // index on the insert, below, whoever raced it.
                const holds = handle.collection(HOLD_COLLECTION);
                const hold = new OfferingHold(offeringId, reason);
                hold.id = globalThis.crypto.randomUUID();
                hold.offeringName = String(listed['name']);
                hold.vendorId = String(listed['vendorId']);
                hold.heldAt = at;
                hold.heldBy = by;
                await holds.insertOne(
                  {
                    ...serializeEntity(OfferingHold, hold),
                    heldAt: at,
                    [IN_FORCE_KEY]: offeringId,
                  },
                  { session },
                );
                await handle
                  .collection(PROJECTION_COLLECTION)
                  .updateOne(
                    { offeringId },
                    { $set: { operatorHeld: true } },
                    { session },
                  );
                return hold;
              },
              catch: error =>
                isDuplicateKey(error)
                  ? new OfferingAlreadyHeld({ offeringId })
                  : mongoUnitFault(error),
            }),
          )
          .pipe(
            Effect.flatMap(settled),
            Effect.flatMap(answered<OfferingNotListed>),
          ),
      release: (holdId, { by, at }) =>
        units
          .run(unit =>
            Effect.tryPromise({
              try: async () => {
                const { db: handle, session } = unit.handle;
                const holds = handle.collection(HOLD_COLLECTION);
                const released = await holds.findOneAndUpdate(
                  { id: holdId, status: 'held' },
                  {
                    $set: {
                      status: 'released',
                      releasedAt: at,
                      releasedBy: by,
                    },
                    $unset: { [IN_FORCE_KEY]: '' },
                  },
                  { session, returnDocument: 'after' },
                );
                if (released === null)
                  // Not in force: released already, or never a hold at all.
                  return (await holds.findOne(
                    { id: holdId },
                    { session, projection: { _id: 1 } },
                  )) === null
                    ? new NotFound({
                        entity: 'marketplace-catalog:offering-hold',
                      })
                    : new HoldNotInForce({ holdId });
                await handle
                  .collection(PROJECTION_COLLECTION)
                  .updateOne(
                    { offeringId: released['offeringId'] },
                    { $set: { operatorHeld: false } },
                    { session },
                  );
                return holdOf(released);
              },
              catch: mongoUnitFault,
            }),
          )
          .pipe(
            Effect.flatMap(settled),
            Effect.flatMap(answered<NotFound | HoldNotInForce>),
          ),
      heldAmong: offeringIds =>
        Effect.tryPromise({
          try: async () => {
            const held = await db
              .collection(HOLD_COLLECTION)
              .find(
                { [IN_FORCE_KEY]: { $in: [...offeringIds] } },
                { projection: { [IN_FORCE_KEY]: 1 } },
              )
              .toArray();
            return held.map(document => String(document[IN_FORCE_KEY]));
          },
          catch: unavailable,
        }),
    };
  }),
);
