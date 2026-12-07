import { AUTHN_DOMAIN } from './role-permissions';

/**
 * Verbs that exist and are named on **no** role, on purpose: reached only
 * through `super-admin`'s `*:*:*`. Each is a line reviewed as one, with its
 * reason, because "granted to nobody" is otherwise indistinguishable from a
 * grant forgotten — and `@r10c/slices` fails a declared verb that neither a
 * role, a crossing, nor this list names, and a line here a role also names.
 */
export const WILDCARD_ONLY_PERMISSIONS: Readonly<Record<string, string>> = {
  // An operator's crossing that may write a shop's records (ADR 0012). The
  // read-only crossing is named on `super-admin`; this one is not named at
  // all, so granting it is never a side effect of editing a role's list.
  [`${AUTHN_DOMAIN}:crossing:act`]:
    'a crossing that writes as the shop is the wildcard holder’s alone',
};
