import {
  parsePermission,
  type Permission,
  permissionsOf,
  PolicyDecisionTag,
} from '@entifix/authz';
import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  RequestPrincipalTag,
  verbEndpoint,
} from '@entifix/business';
import { defineEndpoint, entityKey, implement, NotFound } from '@entifix/core';
import {
  AssignRolesUC,
  InvalidRole,
  Membership,
  namedRole,
  OrganizationEntitlementTag,
  removeRole,
  resolveMemberGrants,
  Role,
  type RoleAssignmentPayload,
  RoleGrantsAboveActor,
  RoleGrantsUngrantable,
  RoleInUse,
  type RolePermissionsPayload,
  SetRolePermissionsUC,
  withStoredPermissions,
} from '@r10c/business-ts-access-management';
import {
  ROLE_PERMISSIONS,
  shopScopedNarrowing,
} from '@r10c/business-ts-authz-grants';
import { Effect, Schema } from 'effect';

import { principalOf } from './request-body.js';

const ROLE_KEY = entityKey(Role, 'role');
const MEMBERSHIP_KEY = entityKey(Membership, 'membership');

/** The caller's shop, or missing: a role belongs to the shop it is written in. */
const shopOf = (context: EntityApiContext) => {
  const organizationId = context.principal?.organizationId;
  return organizationId === undefined
    ? Effect.fail(new NotFound({ entity: 'organization' }))
    : Effect.succeed(organizationId);
};

/**
 * Whether the caller holds `permission`, decided by the policy every service
 * decides with — their rung and the roles their own shop gave them — so an
 * admin cannot mint a role above themselves (ADR 0007's first ceiling).
 */
const holderOf = (context: EntityApiContext) =>
  Effect.map(PolicyDecisionTag, policy => {
    const principal = principalOf(context);
    return (permission: Permission) => {
      const { resource, action } = parsePermission(permission);
      return policy.decide({
        subject: {
          roles: principal.roles,
          ...(principal.grants === undefined
            ? {}
            : { grants: principal.grants }),
        },
        resource,
        action,
      });
    };
  });

/**
 * Who is saving a role, in the shop they act for: what that shop is
 * provisioned for **now** — read live, never off the token, which states the
 * modules as they stood at sign-in (ADR 0096) — and what they hold.
 */
const authorOf = (context: EntityApiContext) =>
  Effect.gen(function* () {
    const organizationId = yield* shopOf(context);
    return {
      organizationId,
      entitledDomains: yield* (yield* OrganizationEntitlementTag).domainsOf(
        organizationId,
      ),
      holds: yield* holderOf(context),
    };
  });

/**
 * A role's name on every save, in the caller's shop, carrying the stored
 * permissions across unjudged: only `set-permissions` writes them, and runs
 * the ceilings on what it writes; a new role grants nothing until it does.
 */
const prepareRole = (role: Role, context: EntityApiContext) =>
  Effect.gen(function* () {
    const organizationId = yield* shopOf(context);
    return yield* namedRole(
      yield* withStoredPermissions(role, organizationId),
      organizationId,
    );
  });

/** `POST /api/role/:id/set-permissions` — what a shop's role grants. */
const setPermissions = verbEndpoint(SetRolePermissionsUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.flatMap(authorOf(context), author =>
      SetRolePermissionsUC.run({
        roleId: String(request.params?.id),
        author,
        payload: request.payload as RolePermissionsPayload,
      }),
    ),
});

/** Delete a role nobody holds; an envelope, as every write answers. */
const deleteRole = (request: EntityApiRequest, context: EntityApiContext) =>
  Effect.gen(function* () {
    const id = String(request.params?.id);
    yield* removeRole(yield* shopOf(context), id);
    return {
      meta: {
        type: 'entity',
        entity: ROLE_KEY,
        links: context.links.collection(),
      },
      data: { id },
    };
  });

/**
 * `/api/role` — a shop's own roles (ADR 0098), read and written by its admin
 * and read by an operator outside any shop. The generic routes serve them;
 * the save runs both ceilings and the delete refuses a role still held.
 */
export const roleApi = defineEntityApi(Role, ROLE_KEY, {
  verbs: ['list', 'get', 'create', 'update', 'delete'],
  guard: { kind: 'permission' },
  narrowing: shopScopedNarrowing<Role>('organizationId'),
  prepare: prepareRole,
  errors: [InvalidRole, RoleGrantsUngrantable, RoleGrantsAboveActor, NotFound],
  override: {
    delete: { errors: [RoleInUse, NotFound], handler: deleteRole },
  },
  useCases: [setPermissions],
});

/** `POST /api/membership/:id/assign-roles` — which of the shop's roles a member holds. */
const assignRoles = verbEndpoint(AssignRolesUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.flatMap(shopOf(context), organizationId =>
      AssignRolesUC.run({
        organizationId,
        membershipId: String(request.params?.id),
        payload: request.payload as RoleAssignmentPayload,
      }),
    ),
});

/**
 * `/api/membership` — a shop's staff, as its admin assigns them roles
 * (ADR 0098). Read-only here: a membership is written by an invitation, and
 * its roles by `assign-roles`.
 */
export const membershipApi = defineEntityApi(Membership, MEMBERSHIP_KEY, {
  verbs: ['list', 'get'],
  guard: { kind: 'permission' },
  narrowing: shopScopedNarrowing<Membership>('organizationId'),
  useCases: [assignRoles],
});

const Grants = Schema.Struct({ permissions: Schema.Array(Schema.String) });

/**
 * `GET /api/member-grants` — what a shop's roles grant one member, for the
 * fleet's resolvers (ADR 0098). Behind the fleet's shared token rather than a
 * session: the caller is a service resolving its own request's principal, and
 * what it learns is a list of permission names, no tenant record.
 */
const memberGrants = defineEndpoint({
  name: 'member-grants',
  method: 'GET',
  path: '/api/member-grants',
  query: { organizationId: Schema.String, partyId: Schema.String },
  success: Grants,
  errors: [],
  guard: { kind: 'fleet' },
});

/**
 * `GET /api/auth/permissions` — everything the caller may do: what their
 * rung grants and what their shop's roles grant them, resolved as every
 * service resolves it. What the back office filters its navigation with; like
 * any nav filter it protects nothing, and every route still decides for itself.
 */
const sessionPermissions = defineEndpoint({
  name: 'session-permissions',
  method: 'GET',
  path: '/api/auth/permissions',
  success: Grants,
  errors: [],
  guard: { kind: 'session' },
});

export const accessEndpoints = [
  implement(memberGrants, ({ query }) =>
    Effect.map(
      resolveMemberGrants(query.organizationId, query.partyId),
      permissions => ({ permissions }),
    ),
  ),
  implement(sessionPermissions, () =>
    Effect.map(RequestPrincipalTag, principal => ({
      permissions: Array.from(
        new Set([
          ...permissionsOf(ROLE_PERMISSIONS, principal.roles),
          ...(principal.grants ?? []),
        ]),
      ),
    })),
  ),
] as const;
