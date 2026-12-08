import { Actions } from '@entifix/authz';

/** The actions every entity shares, labelled once rather than per entity. */
const SHARED_ACTIONS: ReadonlySet<string> = new Set<string>(Actions);

const camel = (kebab: string): string =>
  kebab.replace(/-([a-z0-9])/g, (_, next: string) => next.toUpperCase());

/** The catalog keys a permission is shown by, in a role's picker. */
export interface PermissionLabelKeys {
  /** The module it belongs to: the picker's group. */
  readonly group: string;
  /** What it acts on: an entity's plural, or everything in the module. */
  readonly subject: string;
  /** What it does: a shared action, or the verb's own label. */
  readonly action: string;
}

/**
 * How a shop's admin reads a permission while building a role (ADR 0098),
 * from keys the catalog already holds — a module's name, an entity's plural, a
 * verb's own label — so the picker needs no sentence per permission, and a
 * verb added to an entity is labelled the moment its `@useCase()` is.
 * `@r10c/i18n-check` fails a grantable permission any of whose keys is
 * missing.
 */
export const permissionLabelKeys = (
  permission: string,
): PermissionLabelKeys => {
  const [domain = '', entity = '', action = ''] = permission.split(':');
  return {
    group: `r10c:auth.modules.names.${domain}`,
    subject:
      entity === '*' ? 'r10c:auth.roles.everything' : `entity:${entity}.plural`,
    action: SHARED_ACTIONS.has(action)
      ? `r10c:auth.roles.actions.${action}`
      : `entity:${entity}.useCases.${camel(action)}`,
  };
};
