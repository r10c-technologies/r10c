import { NotFound, type TechnicalFailure, Unavailable } from '@entifix/core';
import { MongoClientTag, MongoDatabaseTag } from '@entifix/mongo';
import { mongoUnitFault } from '@entifix/mongo/transactions';
import {
  type EventBus,
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import { buyerPartyIdOf } from '@r10c/business-ts-authn';
import {
  type MemberAdded,
  type MemberAdmission,
  type MemberUserIds,
  type Onboarding,
  ORGANIZATION_TRANSITIONS,
  OrganizationLifecycleTag,
  OrganizationStatus,
  type OrganizationTransition,
  type ShopMember,
} from '@r10c/business-ts-party-management';
import { Effect, Layer } from 'effect';
import type { ClientSession, Db, MongoClient } from 'mongodb';

import {
  ORGANIZATION_COLLECTION,
  type OrganizationWriteExtra,
  standingOf,
  writeOrganization,
} from './organization-announcements.js';

const INDIVIDUAL = 'individual';
const PARTY_ROLE = 'party-role';
const MEMBERSHIP = 'membership';

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/**
 * A shop's admin as `auth` rows: their party (kept if they already have one),
 * the `vendor` role they play there and their membership. Ids are derived from
 * the user and the organization, so a second invitation upserts the same rows.
 * The membership is their default only when it is their first: someone who
 * already runs a shop keeps signing in to it (#527).
 *
 * The membership carries the member's name for the shop's staff list
 * (ADR 0098), and no role: what a staff member may do is assigned by the shop,
 * after, through `assign-roles`.
 */
export const memberRows =
  (organizationId: string, member: ShopMember) =>
  ({ db, session }: { readonly db: Db; readonly session: ClientSession }) =>
    Effect.tryPromise({
      try: async () => {
        const individuals = db.collection(INDIVIDUAL);
        const party = await individuals.findOne(
          { userId: member.userId },
          { session },
        );
        const partyId =
          typeof party?.['id'] === 'string'
            ? party['id']
            : buyerPartyIdOf(member.userId);
        if (party === null) {
          await individuals.updateOne(
            { userId: member.userId },
            {
              $setOnInsert: {
                id: partyId,
                fullName: member.fullName,
                userId: member.userId,
              },
            },
            { upsert: true, session },
          );
        }
        const memberships = db.collection(MEMBERSHIP);
        const earlier = await memberships.findOne({ partyId }, { session });
        // Keyed on what the rows mean, never on the ids derived here: a member
        // the seed or an earlier path wrote under another id is found, not
        // written a second time beside it.
        await db.collection(PARTY_ROLE).updateOne(
          { partyId, role: 'vendor', organizationId },
          {
            $setOnInsert: {
              id: `party-role-${member.userId}-vendor-${organizationId}`,
            },
          },
          { upsert: true, session },
        );
        const membership = await memberships.updateOne(
          { partyId, organizationId },
          {
            $setOnInsert: {
              id: `membership-${member.userId}-${organizationId}`,
              roleIds: [],
              isDefault: earlier === null,
            },
            $set: { memberName: member.fullName },
          },
          { upsert: true, session },
        );
        const written = await memberships.findOne(
          { partyId, organizationId },
          { session, projection: { id: 1 } },
        );
        // The upsert says whether they were a member already: no read
        // beforehand, which another invitation could race.
        return {
          membership:
            membership.upsertedCount === 1
              ? ('added' as const)
              : ('already-member' as const),
          membershipId: String(written?.['id']),
        };
      },
      catch: mongoUnitFault,
    });

/** The user ids behind every membership in `organizationId`. */
export const memberUserIdsOf = (
  db: Db,
  organizationId: string,
): Effect.Effect<MemberUserIds, Unavailable> =>
  Effect.tryPromise({
    try: async () => {
      const memberships = await db
        .collection(MEMBERSHIP)
        .find({ organizationId })
        .toArray();
      const partyIds = memberships.map(row => row['partyId']);
      if (partyIds.length === 0) return [];
      const parties = await db
        .collection(INDIVIDUAL)
        .find({ id: { $in: partyIds } })
        .toArray();
      return parties
        .map(party => party['userId'])
        .filter((userId): userId is string => typeof userId === 'string');
    },
    catch: storeUnavailable,
  });

/**
 * The operator's side of an organization over the `auth` store (ADR 0097).
 * Every write goes through {@link writeOrganization}, so the record, its
 * entitlement, its admin's rows and its announcement are one unit, and every
 * status check is made by that unit rather than read beforehand.
 */
export const makeMongoOrganizationLifecycle = (
  client: MongoClient,
  db: Db,
  source: string,
  bus: EventBus,
  maxAttempts: number,
) => {
  const write = (
    row: Readonly<Record<string, unknown>>,
    extra: OrganizationWriteExtra,
  ) =>
    writeOrganization(client, db, row, source, new Date(), extra).pipe(
      Effect.provideService(EventBusTag, bus),
      Effect.provideService(OutboxMaxAttempts, maxAttempts),
    );

  return {
    slugFree: (slug: string): Effect.Effect<boolean, TechnicalFailure> =>
      Effect.tryPromise({
        try: () => db.collection(ORGANIZATION_COLLECTION).findOne({ slug }),
        catch: storeUnavailable,
      }).pipe(Effect.map(holder => holder === null)),

    standing: (organizationId: string) =>
      Effect.tryPromise({
        try: () =>
          db
            .collection(ORGANIZATION_COLLECTION)
            .findOne({ id: organizationId }),
        catch: storeUnavailable,
      }).pipe(
        Effect.flatMap(stored =>
          stored === null
            ? Effect.fail(new NotFound({ entity: 'organization' }))
            : Effect.succeed(standingOf(stored)),
        ),
      ),

    onboard: (onboarding: Onboarding) =>
      write(
        {
          id: onboarding.organizationId,
          name: onboarding.name,
          slug: onboarding.slug,
          status: OrganizationStatus.Active,
          statusReason: '',
        },
        {
          // A person creates no sample store (#676).
          initial: { sampleStore: false },
          domains: onboarding.domains,
          expect: 'absent',
          alongside: memberRows(onboarding.organizationId, onboarding.admin),
        },
      ).pipe(Effect.asVoid),

    setDomains: (organizationId: string, domains: readonly string[]) =>
      write(
        { id: organizationId },
        {
          domains,
          expect: {
            status: OrganizationStatus.Active,
            transition: 'set-entitlements',
          },
        },
      ).pipe(Effect.andThen(memberUserIdsOf(db, organizationId))),

    transition: (
      organizationId: string,
      transition: OrganizationTransition,
      reason: string,
    ) =>
      write(
        {
          id: organizationId,
          status: ORGANIZATION_TRANSITIONS[transition].to,
          statusReason: reason,
        },
        {
          expect: {
            status: ORGANIZATION_TRANSITIONS[transition].from,
            transition,
          },
        },
      ).pipe(Effect.andThen(memberUserIdsOf(db, organizationId))),

    addMember: (
      organizationId: string,
      member: ShopMember,
      admission: MemberAdmission,
    ) =>
      Effect.gen(function* () {
        // The last attempt's answer: a unit retried on contention runs its
        // rows again, and only the one that committed counts.
        let outcome: MemberAdded = {
          membership: 'already-member',
          membershipId: '',
        };
        yield* write(
          { id: organizationId },
          {
            expect: {
              status: OrganizationStatus.Active,
              transition: admission,
            },
            alongside: handle =>
              memberRows(
                organizationId,
                member,
              )(handle).pipe(
                Effect.map(added => {
                  outcome = added;
                }),
              ),
            touch: false,
          },
        );
        return outcome;
      }),
  };
};

/** The lifecycle port over the `auth` store (ADR 0097). */
export const MongoOrganizationLifecycleLayer = Layer.effect(
  OrganizationLifecycleTag,
  Effect.gen(function* () {
    return makeMongoOrganizationLifecycle(
      yield* MongoClientTag,
      yield* MongoDatabaseTag,
      yield* EventSourceTag,
      yield* EventBusTag,
      yield* OutboxMaxAttempts,
    );
  }),
);
