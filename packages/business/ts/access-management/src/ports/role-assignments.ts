import type { Permission } from '@entifix/authz';
import type { EntifixFailure, NotFound, TechnicalFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

/**
 * Roles as their assignments see them — the reads and the one write the
 * generic role and membership routes cannot make (ADR 0098).
 */
export class RoleAssignmentsTag extends Context.Service<
  RoleAssignmentsTag,
  {
    /** How many memberships hold `roleId`: a role still held is not deleted. */
    readonly holders: (
      roleId: string,
    ) => Effect.Effect<number, TechnicalFailure>;
    /** Of `roleIds`, those that are `organizationId`'s own roles. */
    readonly ownRoles: (
      organizationId: string,
      roleIds: readonly string[],
    ) => Effect.Effect<readonly string[], TechnicalFailure>;
    /**
     * Set the roles of the membership `membershipId` in `organizationId`; a
     * membership of another organization is `NotFound`, exactly as one that
     * does not exist.
     */
    readonly assign: (
      organizationId: string,
      membershipId: string,
      roleIds: readonly string[],
    ) => Effect.Effect<void, NotFound | EntifixFailure>;
    /**
     * The permissions `roleId` of `organizationId` grants as stored; another
     * shop's role is `NotFound`, exactly as one that does not exist.
     */
    readonly permissionsOf: (
      organizationId: string,
      roleId: string,
    ) => Effect.Effect<readonly Permission[], NotFound | TechnicalFailure>;
    /**
     * Write what `roleId` of `organizationId` grants — the one write of a
     * role's permissions, which a generic save carries across untouched.
     */
    readonly setPermissions: (
      organizationId: string,
      roleId: string,
      permissions: readonly Permission[],
    ) => Effect.Effect<void, NotFound | TechnicalFailure>;
    /** Delete `roleId` of `organizationId`; another shop's role is `NotFound`. */
    readonly deleteRole: (
      organizationId: string,
      roleId: string,
    ) => Effect.Effect<void, NotFound | TechnicalFailure>;
    /**
     * Every permission of the roles `partyId`'s membership in
     * `organizationId` holds, as stored and joined — before any ceiling.
     * Empty for no membership.
     */
    readonly rolePermissionsOf: (
      organizationId: string,
      partyId: string,
    ) => Effect.Effect<readonly Permission[], TechnicalFailure>;
  }
>()('@r10c/access-management/RoleAssignments') {}
