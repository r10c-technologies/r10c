import { type Permission } from '@entifix/authz';

import { MODULES } from './modules';
import { ROLE_PERMISSIONS } from './role-permissions';
import { WILDCARD_ONLY_PERMISSIONS } from './wildcard-only-permissions';

const MODULE_DOMAINS: ReadonlySet<string> = new Set(
  MODULES.map(module => module.domain),
);

/**
 * The `<domain>` segment of a permission — the first of three, so it always
 * exists — which is the module its organization must be entitled to.
 */
export const permissionDomain = (permission: Permission): string =>
  permission.slice(0, permission.indexOf(':'));

/**
 * What a shop's own role may grant its staff (ADR 0098): what a shop's
 * `admin` holds, within the modules a shop can be provisioned for — so never
 * the platform vocabulary, a payment the platform took, nor a shop's own
 * administration (its staff, its roles, its fiscal identity), which stays the
 * `admin`'s.
 *
 * The one list two readers share: the role editor offers exactly these, and
 * the use case refuses anything else, so a crafted request cannot ask for what
 * the screen never showed. The organization's entitlements narrow it again, per
 * shop, when a role is saved and when its grants are resolved.
 */
export const GRANTABLE_PERMISSIONS: readonly Permission[] =
  ROLE_PERMISSIONS.admin.filter(
    permission =>
      MODULE_DOMAINS.has(permissionDomain(permission)) &&
      !(permission in WILDCARD_ONLY_PERMISSIONS),
  );

const GRANTABLE: ReadonlySet<string> = new Set(GRANTABLE_PERMISSIONS);

/** The permissions in `permissions` a shop's role may not grant. */
export const ungrantablePermissions = (
  permissions: readonly string[],
): readonly string[] => permissions.filter(each => !GRANTABLE.has(each));
