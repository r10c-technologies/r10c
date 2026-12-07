import {
  buyerPartyIdOf,
  type SessionScopeResolver,
  SessionScopeResolverTag,
} from '@r10c/business-ts-authn';
import { CLOSED_ORGANIZATION_STATUSES } from '@r10c/business-ts-party-contracts';
import type { PartyRoleName } from '@r10c/business-ts-party-management';
import { isPartyRoleName } from '@r10c/business-ts-party-management';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

import { ENTITLEMENT_COLLECTION } from './organization-announcements.js';
import { entitledDomainsOf } from './organization-entitlement.js';

/**
 * An account with no party record at all — a self-registered sign-up, which has
 * created no `Individual` yet. That is precisely a buyer, and `customer` is
 * also the safest thing to be wrong about: it is the population with the least
 * reach, and it holds no tenant scope.
 */
const DEFAULT_PARTY_ROLE: PartyRoleName = 'customer';

/**
 * Which organization-less role wins when a party holds more than one.
 *
 * ⚠️ **This is no longer the main rule, and the narrowing is the point of #76.**
 * A role is played in a context, so the role a session opens under is the one
 * played in the organization the session opened under. Precedence survives only
 * where there is no context to read: a party with no membership has nothing but
 * organization-less rows, and nothing in the session says which it meant.
 *
 * The residual that leaves, stated so it is not rediscovered as a bug: staff who
 * are also buyers still open an operator session, because `operator` and
 * `customer` are both organization-less. Closing that needs an explicit choice
 * at sign-in — a role switch, which re-mints the token through the path that
 * already exists — and it is not built.
 */
const PARTY_ROLE_PRECEDENCE: readonly PartyRoleName[] = [
  'operator',
  'vendor',
  'customer',
];

/** Every role this party holds, narrowed to the closed set. */
const rolesHeld = async (
  db: Db,
  partyId: unknown,
  organizationId: string | undefined,
): Promise<Set<PartyRoleName>> => {
  const docs = await db
    .collection('party-role')
    .find(
      organizationId === undefined
        ? // No context to read, so only the platform-wide rows are candidates.
          // `$in` rather than `$exists: false`, because a row written with an
          // explicit `null` is the same fact as a row without the member.
          { partyId, organizationId: { $in: [null, undefined] } }
        : { partyId, organizationId },
    )
    .toArray();

  // Narrowed rather than cast: the set is closed, and a document carrying
  // something outside it must not become a plane selector.
  return new Set(
    docs
      .map(doc => doc['role'])
      .filter((role): role is PartyRoleName => isPartyRoleName(role)),
  );
};

/**
 * Which role this session opens as.
 *
 * The role is a `PartyRole` **record**, not a column on the party: a party plays
 * many roles over time and several at once, which a single column could not
 * express (ADR 0022). The claim is one value and it selects a storage plane, so
 * a party holding several needs a rule — and the rule is the context.
 *
 * With an organization, the answer is the role played **there**. A party with a
 * membership but no role row in it falls back to the platform-wide rows rather
 * than to `customer` directly: holding `operator` and being a member of an
 * organization you have no vendor row in is a real shape, and answering
 * `customer` would silently narrow a session that should have been wider. The
 * direction to be wrong in is stated because both directions are wrong in some
 * way — narrowing silently is the failure nobody notices, widening is the one
 * that shows up immediately, and this path picks the second only when the first
 * would have invented a role the party does not hold.
 */
const resolvePartyRole = async (
  db: Db,
  partyId: unknown,
  organizationId: string | undefined,
): Promise<PartyRoleName> => {
  const inContext =
    organizationId === undefined
      ? new Set<PartyRoleName>()
      : await rolesHeld(db, partyId, organizationId);
  const held =
    inContext.size > 0 ? inContext : await rolesHeld(db, partyId, undefined);

  return (
    PARTY_ROLE_PRECEDENCE.find(role => held.has(role)) ?? DEFAULT_PARTY_ROLE
  );
};

/** The scope a session opens with, for one party in one organization. */
const scopeIn = async (
  db: Db,
  party: Record<string, unknown>,
  organizationId: unknown,
) => {
  // Narrowed rather than cast, for the reason every other field here is: a
  // document whose `id` is missing or of another type must not become an
  // identity a downstream read is scoped by.
  const partyId = typeof party['id'] === 'string' ? party['id'] : undefined;
  const partyRole = await resolvePartyRole(
    db,
    party['id'],
    typeof organizationId === 'string' ? organizationId : undefined,
  );

  if (typeof organizationId !== 'string') {
    // No membership, so no organization and nothing to be provisioned for.
    // The empty list is never consulted: `organizationId` being absent is
    // what tells every consumer the ceiling does not apply.
    return { partyId, partyRole, entitlements: [] };
  }

  // What the organization actually bought (ADR 0007). Read here rather than
  // per request because it changes on provisioning, which is rare, and a
  // lookup on the hot path is exactly what carrying it on the session
  // avoids. The cost is stated: a change is stale until the next sign-in.
  const entitlement = await db
    .collection(ENTITLEMENT_COLLECTION)
    .findOne({ organizationId });

  return {
    organizationId,
    partyId,
    partyRole,
    entitlements: entitledDomainsOf(entitlement),
  };
};

/**
 * A party's memberships in organizations that are not suspended (ADR 0097),
 * and whether it holds any membership at all. A suspended shop is skipped
 * everywhere a session's scope is chosen: at sign-in, at a switch and in the
 * switcher's list.
 */
const liveMemberships = async (db: Db, partyId: unknown) => {
  const rows = await db.collection('membership').find({ partyId }).toArray();
  if (rows.length === 0) return { rows, held: false };
  const suspended = await db
    .collection('organization')
    .find({
      id: { $in: rows.map(row => row['organizationId']) },
      // An archived shop is as closed as a suspended one: the storefront hides
      // both (ADR 0097), so neither opens a session either.
      status: { $in: CLOSED_ORGANIZATION_STATUSES },
    })
    .toArray();
  const out = new Set(suspended.map(organization => organization['id']));
  return {
    rows: rows.filter(row => !out.has(row['organizationId'])),
    held: true,
  };
};

/**
 * The indexes that make a buyer's first sign-in safe to race (ADR 0093): one
 * party per user, and one record per role row. With them, two tabs signing in
 * at once upsert the same derived ids and the server retries the loser onto
 * the winner's document, instead of leaving two parties for one person.
 */
export const ensurePartyIndexes = (db: Db): Effect.Effect<void> =>
  Effect.promise(async () => {
    await db
      .collection('individual')
      .createIndex({ userId: 1 }, { unique: true, sparse: true });
    await db.collection('party-role').createIndex({ id: 1 }, { unique: true });
    // Two onboardings racing for one slug leave one shop (ADR 0097): the read
    // before the write is the polite answer, this index is the decision.
    await db
      .collection('organization')
      .createIndex({ slug: 1 }, { unique: true, sparse: true });
    // Every refresh asks `isMember` (ADR 0097 §2): two point reads it serves.
    await db
      .collection('membership')
      .createIndex({ partyId: 1, organizationId: 1 });
    await db.collection('organization').createIndex({ id: 1 });
  });

export const makeMongoSessionScopeResolver = (
  db: Db,
): SessionScopeResolver => ({
  forUser: (userId: string) =>
    Effect.promise(async () => {
      const party = await db.collection('individual').findOne({ userId });
      if (party === null) {
        return { partyRole: DEFAULT_PARTY_ROLE, entitlements: [] };
      }

      // ⚠️ **The membership is resolved first, and the role is read from it.**
      // A role is played in a context, so which organization the session opened
      // under is what decides which of a party's roles it opens as (#76). The
      // two lookups used to happen independently and never meet, which is how
      // "widest role anywhere" became the rule by default.
      const { rows, held } = await liveMemberships(db, party['id']);
      const preferred =
        rows.find(row => row['isDefault'] === true) ??
        // A membership exists but none is flagged default — take any rather
        // than stranding the member with no tenant scope at all.
        rows[0];
      if (held && preferred === undefined) {
        const scope = await scopeIn(db, party, undefined);
        return { ...scope, suspended: true as const };
      }

      return scopeIn(db, party, preferred?.['organizationId']);
    }),

  forMembership: (userId: string, organizationId: string) =>
    Effect.promise(async () => {
      const party = await db.collection('individual').findOne({ userId });
      if (party === null) return undefined;
      // The membership is the authority, never the id the caller sent: no row,
      // no scope, whatever organization was named.
      const { rows } = await liveMemberships(db, party['id']);
      return rows.some(row => row['organizationId'] === organizationId)
        ? scopeIn(db, party, organizationId)
        : undefined;
    }),

  // Three point reads, and no scope built: a refresh asks only whether the
  // session's shop still holds this user (ADR 0097 §2).
  isMember: (userId: string, organizationId: string) =>
    Effect.promise(async () => {
      const party = await db.collection('individual').findOne({ userId });
      if (party === null) return false;
      const membership = await db
        .collection('membership')
        .findOne({ partyId: party['id'], organizationId });
      if (membership === null) return false;
      const closed = await db.collection('organization').findOne({
        id: organizationId,
        status: { $in: CLOSED_ORGANIZATION_STATUSES },
      });
      return closed === null;
    }),

  forBuyer: (userId: string, fullName: string) =>
    Effect.promise(async () => {
      // First sight writes the party; every later sign-in finds it. Keyed on
      // the user rather than on the derived id, so a member whose party the
      // seed or an invitation wrote keeps that party as a buyer too.
      await db
        .collection('individual')
        .updateOne(
          { userId },
          { $setOnInsert: { id: buyerPartyIdOf(userId), fullName, userId } },
          { upsert: true },
        );
      const party = await db.collection('individual').findOne({ userId });
      // Narrowed rather than cast, like every id here — though the upsert
      // above is what guarantees there is one to find.
      const partyId =
        typeof party?.['id'] === 'string'
          ? party['id']
          : buyerPartyIdOf(userId);
      // A platform-wide row, so "who are this platform's buyers" is a query
      // rather than an absence (ADR 0022). Its id is derived for the same
      // reason the party's is.
      await db.collection('party-role').updateOne(
        { id: `${partyId}:customer` },
        {
          $setOnInsert: {
            id: `${partyId}:customer`,
            partyId,
            role: 'customer',
          },
        },
        { upsert: true },
      );
      return {
        partyId,
        partyRole: 'customer' as const,
        entitlements: [] as const,
      };
    }),

  membershipsOf: (userId: string) =>
    Effect.promise(async () => {
      const party = await db.collection('individual').findOne({ userId });
      if (party === null) return [];
      const { rows } = await liveMemberships(db, party['id']);
      const choices = await Promise.all(
        rows
          .map(row => ({
            organizationId: row['organizationId'],
            isDefault: row['isDefault'] === true,
          }))
          .filter(
            (row): row is { organizationId: string; isDefault: boolean } =>
              typeof row.organizationId === 'string',
          )
          .map(async row => {
            const organization = await db
              .collection('organization')
              .findOne({ id: row.organizationId });
            const name = organization?.['name'];
            return {
              organizationId: row.organizationId,
              ...(typeof name === 'string' ? { name } : {}),
              isDefault: row.isDefault,
            };
          }),
      );
      // Default first, the rest in the order they were stored.
      return [
        ...choices.filter(choice => choice.isDefault),
        ...choices.filter(choice => !choice.isDefault),
      ];
    }),
});

/** Control-plane lookup, so it rides on the service's own Mongo connection. */
export const SessionScopeResolverLayer = (db: Db) =>
  Layer.succeed(SessionScopeResolverTag, makeMongoSessionScopeResolver(db));
