import type { SliceDeclaration } from '../types.js';

/**
 * Identity, party and access. The one slice with a declared multi-domain store:
 * a `UserIdentity`, the `Individual` behind it and the `Membership` granting it
 * a role are written in the same breath at sign-in and provisioning, and pulling
 * them apart is a data migration, not a refactor.
 */
export const authSlice: SliceDeclaration = {
  name: 'auth',
  status: 'active',
  domains: ['authn', 'party-management', 'access-management'],
  stores: [
    {
      name: 'auth',
      plane: 'control',
      hosts: ['authn', 'party-management', 'access-management'],
      partitioning: 'single',
      truth: 'system-of-record',
      bindingReason:
        'Identity, party and access records are written together at sign-in and ' +
        'at provisioning; separating them needs a data migration. Accepted ' +
        'deliberately — an Organization is what makes a tenant handle derivable, ' +
        'so it cannot itself live behind one.',
    },
    {
      name: 'session',
      plane: 'control',
      // Session and one-time-token records are not `@entity()` classes — they
      // are written through `SessionStore`/`OneTimeTokenStore` ports over Redis.
      // A store with no hosted domain is legitimate; a domain with no store is
      // what the first invariant rules out.
      hosts: [],
      partitioning: 'single',
      truth: 'system-of-record',
    },
  ],
  deployments: ['auth-service'],
  coDeployedWith: [],
  exposedAPIs: [
    'GET /.well-known/jwks.json',
    'POST /api/auth/oidc/start',
    'POST /api/auth/oidc/callback',
    'POST /api/auth/refresh',
    'POST /api/auth/logout',
    'POST /api/auth/backchannel-logout',
    'POST /api/auth/provider-events',
    'GET /api/auth/session/:sessionId',
    'GET /api/auth/sessions',
    'GET /api/auth/memberships',
    'GET /api/auth/devices',
    'GET /api/dev/outbox',
    'GET|POST /api/user-identity',
    'GET /api/user-identity/:id',
    'GET /api/user-identity/$metadata',
    // A shop's modules, read live and narrowed to its active organization
    // (ADR 0096).
    'GET /api/entitlement',
    'POST /api/user-identity/:id/update-aspects',
    'POST /api/user-identity/:id/revoke-sessions',
    'POST /api/user-identity/sign-out-others',
    'POST /api/user-identity/switch-organization',
    'GET /api/user-identity/:id/sessions',
    'GET /api/entity-identifier{,/:id}',
    'GET /api/entity-identifier/$metadata',
    'GET /api/user-device/$metadata',
    'POST /api/user-device/:id/sign-out-session',
    // The organization's own fiscal identity (ADR 0078 §6).
    'GET /api/organization/$metadata',
    'GET /api/organization/:id/fiscal-identity',
    'POST /api/organization/:id/set-fiscal-identity',
    // Whether it takes payment links (ADR 0081 §1).
    'GET /api/organization/:id/payment-link-acceptance',
    'POST /api/organization/:id/set-payment-link-acceptance',
    'GET /api/organization/:id/whatsapp-number',
    'POST /api/organization/:id/set-whatsapp-number',
    // The operator's side of a shop (ADR 0097): every organization listed and
    // read, a shop opened, and its lifecycle verbs.
    'GET /api/organization',
    'GET /api/organization/:id',
    'GET /api/organization/:id/entitlement',
    'POST /api/organization/onboard',
    'POST /api/organization/:id/set-entitlements',
    'POST /api/organization/:id/suspend',
    'POST /api/organization/:id/reinstate',
    'POST /api/organization/:id/invite-admin',
    // A shop staffs itself (ADR 0098): its admin invites a member of staff,
    // writes the shop's own roles, deletes one nobody holds and assigns them;
    // the fleet resolves what a member's roles grant behind its shared token,
    // and a session reads everything it may do, for the navigation.
    'POST /api/organization/:id/invite-staff',
    'GET /api/role',
    'GET /api/role/$metadata',
    'GET /api/role/:id',
    'POST /api/role',
    'PUT /api/role/:id',
    'DELETE /api/role/:id',
    'POST /api/role/:id/set-permissions',
    'GET /api/membership',
    'GET /api/membership/$metadata',
    'GET /api/membership/:id',
    'POST /api/membership/:id/assign-roles',
    'GET /api/member-grants',
    'GET /api/auth/permissions',
    'GET /api/auth/profile',
    // An operator's crossing into one shop (ADR 0012): opened read-only or
    // to act, ended by its operator, and read narrowed — every crossing to
    // the operator, a shop's own to its admin.
    'GET /api/crossing',
    'GET /api/crossing/$metadata',
    'GET /api/crossing/:id',
    'POST /api/crossing/open',
    'POST /api/crossing/act',
    'POST /api/crossing/end',
  ],
  dependantAPIs: [
    'GET /api/config/:service',
    // The reconciler's backstop read (#65). Zitadel's Actions v2 target is
    // fire-and-forget, so an event fired while this process is down is never
    // redelivered — this is how the slice finds out what it missed.
    'POST /admin/v1/events/_search',
  ],
  publishedEvents: ['organization.announced'],
  subscriptions: [],
};
