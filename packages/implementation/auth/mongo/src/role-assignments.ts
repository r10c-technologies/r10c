import type { Permission } from '@entifix/authz';
import { NotFound, Unavailable } from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import { RoleAssignmentsTag } from '@r10c/business-ts-access-management';
import { Effect, Layer } from 'effect';
import type { Db } from 'mongodb';

export const ROLE_COLLECTION = 'role';
export const MEMBERSHIP_COLLECTION = 'membership';

const unavailable = () => new Unavailable({ dependency: 'mongo' });

/** A write that touched no document refused as that document not found. */
const found = (
  entity: string,
  touched: number,
): Effect.Effect<void, NotFound> =>
  touched === 0 ? Effect.fail(new NotFound({ entity })) : Effect.void;

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((each): each is string => typeof each === 'string')
    : [];

/**
 * A shop's roles as their assignments see them, over the `auth` store
 * (ADR 0098). Every read is keyed on the organization as well as the id, so a
 * role or a membership of another shop is invisible here exactly as one that
 * does not exist.
 */
export const makeMongoRoleAssignments = (
  db: Db,
): RoleAssignmentsTag['Service'] => ({
  holders: roleId =>
    Effect.tryPromise({
      try: () =>
        db
          .collection(MEMBERSHIP_COLLECTION)
          .countDocuments({ roleIds: roleId }),
      catch: unavailable,
    }),
  ownRoles: (organizationId, roleIds) =>
    Effect.tryPromise({
      try: () =>
        db
          .collection(ROLE_COLLECTION)
          .find({ organizationId, id: { $in: [...roleIds] } })
          .toArray(),
      catch: unavailable,
    }).pipe(Effect.map(rows => rows.map(row => String(row['id'])))),
  assign: (organizationId, membershipId, roleIds) =>
    Effect.tryPromise({
      try: () =>
        db
          .collection(MEMBERSHIP_COLLECTION)
          .updateOne(
            { id: membershipId, organizationId },
            { $set: { roleIds: [...roleIds] } },
          ),
      catch: unavailable,
    }).pipe(
      Effect.flatMap(touched => found('membership', touched.matchedCount)),
    ),
  permissionsOf: (organizationId, roleId) =>
    Effect.tryPromise({
      try: () =>
        db.collection(ROLE_COLLECTION).findOne({ id: roleId, organizationId }),
      catch: unavailable,
    }).pipe(
      Effect.flatMap(role =>
        role === null
          ? Effect.fail(new NotFound({ entity: 'role' }))
          : Effect.succeed(
              stringsOf(role['permissions']) as readonly Permission[],
            ),
      ),
    ),
  setPermissions: (organizationId, roleId, permissions) =>
    Effect.tryPromise({
      try: () =>
        db
          .collection(ROLE_COLLECTION)
          .updateOne(
            { id: roleId, organizationId },
            { $set: { permissions: [...permissions] } },
          ),
      catch: unavailable,
    }).pipe(Effect.flatMap(touched => found('role', touched.matchedCount))),
  deleteRole: (organizationId, roleId) =>
    Effect.tryPromise({
      try: () =>
        db
          .collection(ROLE_COLLECTION)
          .deleteOne({ id: roleId, organizationId }),
      catch: unavailable,
    }).pipe(Effect.flatMap(touched => found('role', touched.deletedCount))),
  rolePermissionsOf: (organizationId, partyId) =>
    Effect.tryPromise({
      try: async () => {
        const membership = await db
          .collection(MEMBERSHIP_COLLECTION)
          .findOne({ organizationId, partyId });
        const roleIds = stringsOf(membership?.['roleIds']);
        if (roleIds.length === 0) return [];
        const roles = await db
          .collection(ROLE_COLLECTION)
          .find({ organizationId, id: { $in: [...roleIds] } })
          .toArray();
        return roles.flatMap(
          role => stringsOf(role['permissions']) as readonly Permission[],
        );
      },
      catch: unavailable,
    }),
});

/** Indexes the assignment reads walk: a shop's roles, and a member in a shop. */
export const ensureRoleAssignmentIndexes = (db: Db) =>
  Effect.tryPromise({
    try: () =>
      Promise.all([
        db
          .collection(ROLE_COLLECTION)
          .createIndex({ organizationId: 1, id: 1 }),
        db
          .collection(MEMBERSHIP_COLLECTION)
          .createIndex({ organizationId: 1, partyId: 1 }),
        db.collection(MEMBERSHIP_COLLECTION).createIndex({ roleIds: 1 }),
      ]),
    catch: unavailable,
  }).pipe(Effect.asVoid);

export const MongoRoleAssignmentsLayer = Layer.effect(
  RoleAssignmentsTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    yield* ensureRoleAssignmentIndexes(db).pipe(Effect.ignore);
    return makeMongoRoleAssignments(db);
  }),
);
