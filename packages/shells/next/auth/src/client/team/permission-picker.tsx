'use client';

import type { Permission } from '@entifix/authz';
import {
  Alert,
  Checkbox,
  HeadingTwo,
  Stack,
  Text,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import {
  memberGrants,
  permissionLabelKeys,
  type Role,
} from '@r10c/business-ts-access-management';
import {
  GRANTABLE_PERMISSIONS,
  permissionDomain,
} from '@r10c/business-ts-authz-grants';

import { toggled, type useActiveShop } from './shop-reads';

/**
 * A permission as a person reads it: what it acts on, and what it does. A
 * whole module names the module, or a role holding two read as "Todo el
 * módulo — Ver" twice.
 */
export const usePermissionLabel = () => {
  const translate = useTranslateKey();
  return (permission: string) => {
    const keys = permissionLabelKeys(permission);
    const subject =
      permission.split(':')[1] === '*'
        ? `${translate(keys.group)} · ${translate(keys.subject)}`
        : translate(keys.subject);
    return `${subject} — ${translate(keys.action)}`;
  };
};

/** The grantable permissions of the modules the shop has, grouped by module. */
const groupsFor = (domains: readonly string[]) =>
  domains
    .map(domain => ({
      domain,
      permissions: GRANTABLE_PERMISSIONS.filter(
        each => permissionDomain(each) === domain,
      ),
    }))
    .filter(group => group.permissions.length > 0);

/**
 * Of `permissions`, those the picker offers the shop now. What a role holds
 * from a module the shop has since lost has no checkbox to untick, so a save
 * keeps only these — or the ceiling refuses every save of the role.
 */
export const offeredAmong = (
  permissions: readonly string[],
  domains: readonly string[],
): readonly string[] =>
  // The same filter a member's grants are resolved through, so the picker
  // and the service cannot disagree about what a shop's role may hold.
  memberGrants(permissions as readonly Permission[], domains);

/**
 * What a role may grant, as one checkbox per permission, grouped by module
 * (ADR 0098). Only the modules the shop has **now** are offered — read live,
 * as auth-service checks them — and nothing a shop's role may not grant: the
 * list is the same `GRANTABLE_PERMISSIONS` the service holds a save to.
 */
export function PermissionPicker({
  idPrefix,
  shop,
  chosen,
  onChange,
}: {
  readonly idPrefix: string;
  /** The caller's shop, read once by the form that also submits within it. */
  readonly shop: ReturnType<typeof useActiveShop>;
  readonly chosen: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  const t = useT('r10c');
  const translate = useTranslateKey();
  const label = usePermissionLabel();
  if (shop.isLoading) return <Text muted>{t('auth.roles.loading')}</Text>;
  if (shop.data === undefined) {
    return <Alert tone="danger">{t('auth.roles.unreadable')}</Alert>;
  }
  return (
    <Stack gap="s">
      {groupsFor(shop.data.domains).map(group => (
        <fieldset key={group.domain} className="flex flex-col gap-2">
          <legend className="text-step--1 font-semibold">
            {translate(permissionLabelKeys(group.permissions[0] ?? '').group)}
          </legend>
          {group.permissions.map(permission => (
            <Checkbox
              key={permission}
              id={`${idPrefix}-${permission.replaceAll(/[:*]/g, '-')}`}
              data-testid={`permission-${permission}`}
              label={label(permission)}
              checked={chosen.includes(permission)}
              onChange={event =>
                onChange(
                  toggled(chosen, permission, event.currentTarget.checked),
                )
              }
            />
          ))}
        </fieldset>
      ))}
    </Stack>
  );
}

/** What a role grants, on its record: a list a person reads, never ids. */
export function RolePermissionsRegion({ record }: { readonly record: Role }) {
  const t = useT('r10c');
  const label = usePermissionLabel();
  return (
    <section aria-labelledby="role-permissions">
      <Stack gap="s">
        <HeadingTwo id="role-permissions">{t('auth.roles.granted')}</HeadingTwo>
        {record.permissions.length === 0 ? (
          <Text muted data-testid="role-grants-nothing">
            {t('auth.roles.grantsNothing')}
          </Text>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="role-permissions">
            {record.permissions.map(permission => (
              <li key={permission}>
                <Text>{label(permission)}</Text>
              </li>
            ))}
          </ul>
        )}
      </Stack>
    </section>
  );
}
