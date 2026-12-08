/**
 * The auth shell's **server** surface: route handlers, cookie helpers, the
 * principal loader, the redirect allowlist, the permission-annotated nav, and
 * the one page that is a server component.
 *
 * Everything reachable from here either reads `next/headers` or is called by
 * something that does. Keeping it out of the package's main entry is what stops
 * Next stamping a cookie reader as a client reference — the same reason
 * `@entifix/next-shell` splits its own `/server`.
 */
export { AUTH_NAV } from './nav';
export type { Principal, Profile } from './principal-types';
export {
  membershipProxyRoute,
  roleListRoute,
  roleProxyRoute,
  staffListRoute,
} from './server/access-proxy';
export { AccountPage } from './server/account-page';
export { crossingListRoute, crossingProxyRoute } from './server/crossing-proxy';
export { ModulesPage } from './server/modules-page';
export { OrganizationPage } from './server/organization-page';
export {
  organizationListRoute,
  organizationProxyRoute,
} from './server/organization-proxy';
export { authorizationHeader, loadPrincipal } from './server/principal';
export { allowedRedirectOrigins, safeRedirect } from './server/redirect';
export {
  createUserRoute,
  crossingRoute,
  logoutRoute,
  membershipListRoute,
  oidcCallbackRoute,
  oidcStartRoute,
  patchUserRoute,
  revokeOtherSessionsRoute,
  revokeUserSessionsRoute,
  sessionListRoute,
  shopLogoutRoute,
  shopOidcCallbackRoute,
  shopOidcStartRoute,
  signInRoutesFor,
  signOutSessionRoute,
  switchOrganizationRoute,
  userByIdRoute,
  userDeviceMetadataRoute,
  userListRoute,
  userMetadataRoute,
  userSessionListRoute,
} from './server/routes';
export { sessionPermissions } from './server/session-permissions';
export { sessionProfile } from './server/session-profile';
// People, as a source the command palette can search (ADR 0040). Contributed
// beside `AUTH_NAV`, so a host that mounts this shell gains both together.
export { AUTH_SEARCH_SOURCES } from './server/search-sources';
export {
  AUTH_SERVICE_URL,
  type AuthResult,
  clearSessionCookies,
  DEFAULT_REDIRECT,
  readSessionId,
  setSessionCookies,
} from './server/session';

// The palette's create command, contributed beside the nav and the search
// sources so a host that mounts this shell gains all three together.
export { AUTH_COMMANDS } from './commands';
