/**
 * The `auth` slice's shell: the sign-in and account routes, and the
 * composition that binds its cells to the fleet — the control-plane store,
 * Redis sessions, Zitadel, the relay, the organization rebuild walk and the
 * provider lifecycle reconciler. auth-service only mounts it, handing in its
 * seed (ADR 0064).
 */
export {
  AUTH_SLICE,
  authComposition,
  type AuthShellOptions,
  makeAppLayer,
  reportSeedShortfalls,
  type SeedShortfall,
} from './app-layer.js';
export { endpoints, policy } from './endpoints.js';
export {
  LifecycleSweepIntervalMs,
  reconcileOnce,
  reconcilePass,
  startLifecycleReconciler,
} from './lifecycle-reconciler.js';
export {
  rebuildAndReport,
  startOrganizationRebuild,
} from './organization-rebuild.js';
export {
  DEV_SEED_PASSWORD,
  JWT_AUDIENCE,
  JWT_ISSUER,
} from './session-policy.js';
export {
  AuthnHostLayer,
  PROVIDER,
  type ZitadelOidcClients,
  ZitadelOidcClientsLayer,
  ZitadelOidcClientsTag,
  ZitadelProviderPortsLayer,
} from './zitadel-ports.js';
