import {
  type TenantDatabaseResolver,
  TenantDatabaseResolverTag,
} from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import { isDuplicateKey } from '@entifix/mongo/transactions';
import {
  BuyerAlreadyLinked,
  BuyerInviteInvalid,
  type BuyerLinkRow,
  BuyerLinksTag,
} from '@r10c/business-ts-sales-management';
import { Effect, Layer } from 'effect';
import type { Db, MongoClient } from 'mongodb';

/** A customer's storefront link, in the vendor's own `sales_<id>` database. */
export const BUYER_LINK_COLLECTION = 'buyer-link';
/** The control-plane index of which vendors a buyer is linked to (ADR 0093 §3). */
export const SALES_BUYER_LINK_DB = 'sales-buyer-link';
export const BUYER_LINK_INDEX_COLLECTION = 'link';

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/**
 * One link per customer, one customer per buyer, one record per live
 * invitation — partial on the members only some records carry.
 */
export const ensureBuyerLinkIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      const links = db.collection(BUYER_LINK_COLLECTION);
      await links.createIndex(
        { customerId: 1 },
        { unique: true, name: 'customerId_1' },
      );
      await links.createIndex(
        { partyId: 1 },
        {
          unique: true,
          name: 'partyId_1',
          partialFilterExpression: { partyId: { $exists: true } },
        },
      );
      await links.createIndex(
        { inviteDigest: 1 },
        {
          unique: true,
          name: 'inviteDigest_1',
          partialFilterExpression: { inviteDigest: { $exists: true } },
        },
      );
    },
    catch: storeUnavailable,
  });

export const ensureBuyerLinkIndexIndexes = (db: Db) =>
  Effect.tryPromise({
    try: () =>
      db
        .collection(BUYER_LINK_INDEX_COLLECTION)
        .createIndex(
          { partyId: 1, organizationId: 1 },
          { unique: true, name: 'party_organization_1' },
        ),
    catch: storeUnavailable,
  });

interface LinkRecord {
  readonly customerId: string;
  readonly partyId?: string;
  readonly redeemedDigest?: string;
}

/**
 * The `sales` store's buyer links (ADR 0093 §3): the link itself on the
 * vendor's side, in `sales_<organizationId>`, and an index of
 * `(partyId, organizationId)` in the control-plane `sales-buyer-link`
 * database, so a buyer's account page finds their vendors without walking
 * every tenant.
 *
 * The two live in different databases and are written one after the other,
 * never in one transaction: the index first on a link and last on an unlink.
 * A crash between them leaves an index row the vendor's record does not
 * confirm, which every reader drops — never a link the index cannot find.
 */
export const MongoBuyerLinksLayer = Layer.effect(
  BuyerLinksTag,
  Effect.gen(function* () {
    const client = (yield* MongoClientTag) as MongoClient;
    const resolver =
      (yield* TenantDatabaseResolverTag) as TenantDatabaseResolver<Db>;
    const ensured = new Set<string>();

    const linksOf = (organizationId: string) =>
      Effect.gen(function* () {
        const db = yield* resolver.forOrganization(organizationId);
        if (!ensured.has(db.databaseName)) {
          yield* ensureBuyerLinkIndexes(db);
          ensured.add(db.databaseName);
        }
        return db.collection<LinkRecord>(BUYER_LINK_COLLECTION);
      });

    const indexDb = client.db(SALES_BUYER_LINK_DB);
    const index = indexDb.collection<BuyerLinkRow & { partyId: string }>(
      BUYER_LINK_INDEX_COLLECTION,
    );
    let indexReady = false;
    const indexed = Effect.suspend(() =>
      indexReady
        ? Effect.succeed(index)
        : Effect.map(ensureBuyerLinkIndexIndexes(indexDb), () => {
            indexReady = true;
            return index;
          }),
    );

    const attempt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: storeUnavailable });

    const customerOfParty = (organizationId: string, partyId: string) =>
      Effect.flatMap(linksOf(organizationId), links =>
        Effect.map(
          attempt(() => links.findOne({ partyId }, { projection: { _id: 0 } })),
          found => found?.customerId,
        ),
      );

    return {
      invite: (organizationId, customerId, digest, expiresAt) =>
        Effect.flatMap(linksOf(organizationId), links =>
          Effect.asVoid(
            attempt(() =>
              links.updateOne(
                { customerId },
                { $set: { inviteDigest: digest, inviteExpiresAt: expiresAt } },
                { upsert: true },
              ),
            ),
          ),
        ),

      redeem: (organizationId, digest, partyId, at) =>
        Effect.gen(function* () {
          const links = yield* linksOf(organizationId);
          const invited = yield* attempt(() =>
            links.findOne(
              {
                $or: [
                  { inviteDigest: digest, inviteExpiresAt: { $gt: at } },
                  // A redelivered redemption answers what the first did.
                  { redeemedDigest: digest, partyId },
                ],
              },
              { projection: { _id: 0 } },
            ),
          );
          if (invited === null) return yield* new BuyerInviteInvalid({});
          if (invited.partyId === partyId)
            return { customerId: invited.customerId };
          if (invited.partyId !== undefined)
            return yield* new BuyerAlreadyLinked({});
          const already = yield* customerOfParty(organizationId, partyId);
          if (already !== undefined) return yield* new BuyerAlreadyLinked({});

          // The index first: a crash after it leaves a row nothing confirms.
          const rows = yield* indexed;
          yield* attempt(() =>
            rows.updateOne(
              { partyId, organizationId },
              { $set: { customerId: invited.customerId } },
              { upsert: true },
            ),
          );
          // A link write that loses leaves the index naming this customer:
          // put it back to what the records say, so a race between two
          // invitations to one buyer never hides the link that won.
          const repair = Effect.flatMap(
            customerOfParty(organizationId, partyId),
            linked =>
              linked === undefined
                ? Effect.asVoid(
                    attempt(() =>
                      rows.deleteOne({
                        partyId,
                        organizationId,
                        customerId: invited.customerId,
                      }),
                    ),
                  )
                : Effect.asVoid(
                    attempt(() =>
                      rows.updateOne(
                        { partyId, organizationId },
                        { $set: { customerId: linked } },
                      ),
                    ),
                  ),
          );
          const written = yield* Effect.tryPromise({
            try: () =>
              links.updateOne(
                {
                  customerId: invited.customerId,
                  inviteDigest: digest,
                  partyId: { $exists: false },
                },
                {
                  $set: { partyId, redeemedDigest: digest, linkedAt: at },
                  $unset: { inviteDigest: '', inviteExpiresAt: '' },
                },
              ),
            catch: error =>
              isDuplicateKey(error)
                ? new BuyerAlreadyLinked({})
                : storeUnavailable(),
          }).pipe(
            Effect.tapError(error =>
              error._tag === 'BuyerAlreadyLinked' ? repair : Effect.void,
            ),
          );
          if (written.matchedCount === 0) {
            yield* repair;
            return yield* new BuyerInviteInvalid({});
          }
          return { customerId: invited.customerId };
        }),

      customerOfParty,

      unlink: (organizationId, by) =>
        Effect.gen(function* () {
          const links = yield* linksOf(organizationId);
          // The vendor's side also takes back an invitation still unredeemed.
          const withdrew =
            'customerId' in by
              ? (yield* attempt(() =>
                  links.updateOne(
                    {
                      customerId: by.customerId,
                      inviteDigest: { $exists: true },
                    },
                    { $unset: { inviteDigest: '', inviteExpiresAt: '' } },
                  ),
                )).modifiedCount > 0
              : false;
          const filter =
            'customerId' in by
              ? { customerId: by.customerId, partyId: { $exists: true } }
              : { partyId: by.partyId };
          const found = yield* attempt(() =>
            links.findOne(filter, { projection: { _id: 0 } }),
          );
          if (found?.partyId === undefined) return withdrew;
          const partyId = found.partyId;
          yield* attempt(() =>
            links.updateOne(
              { customerId: found.customerId, partyId },
              { $unset: { partyId: '', redeemedDigest: '', linkedAt: '' } },
            ),
          );
          // The index last: a crash before it leaves a row nothing confirms.
          yield* attempt(() => index.deleteOne({ partyId, organizationId }));
          return true;
        }),

      vendorsOf: partyId =>
        Effect.map(
          attempt(() =>
            index.find({ partyId }, { projection: { _id: 0 } }).toArray(),
          ),
          rows =>
            rows.map(row => ({
              organizationId: row.organizationId,
              customerId: row.customerId,
            })),
        ),
    };
  }),
);
