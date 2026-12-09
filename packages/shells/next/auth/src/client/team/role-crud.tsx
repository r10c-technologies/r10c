'use client';

import { type EntityVerbFormProps, makeEntityCrud } from '@entifix/next-shell';
import { Stack, Text, useT } from '@entifix/react-controls';
import { Role } from '@r10c/business-ts-access-management';
import { useState } from 'react';

import { useRoleAdapters } from './access-adapters';
import {
  offeredAmong,
  PermissionPicker,
  RolePermissionsRegion,
} from './permission-picker';
import { useActiveShop } from './shop-reads';

/** Where a shop's roles are defined. */
export const ROLES_PATH = '/team/roles';

/** The name the `set-permissions` verb declares its form under. */
export const ROLE_PERMISSIONS_FORM = 'role-permissions';

/**
 * What `set-permissions` asks for: every permission the role grants after
 * the change, starting from what it grants now.
 */
export function RolePermissionsForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Role>) {
  const t = useT('r10c');
  const [chosen, setChosen] = useState<readonly string[]>(record.permissions);
  const shop = useActiveShop();
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          permissions: [...offeredAmong(chosen, shop.data?.domains ?? [])],
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('auth.roles.pickerHint')}</Text>
        <PermissionPicker
          idPrefix={formId}
          shop={shop}
          chosen={chosen}
          onChange={setChosen}
        />
      </Stack>
    </form>
  );
}

/**
 * The list names each role; what it grants is on its record, read as a
 * person reads it. A column would print the raw permission keys.
 */
const ROLE_LIST_VIEW = {
  hiddenColumns: ['id', 'organizationId', 'permissions'],
} as const;

/**
 * Roles (ADR 0098): a shop's own, named and saved as any master is, each
 * granting what `set-permissions` gives it. The form shows the name alone —
 * the permissions are a picker the generic form cannot draw, so a save
 * carries the stored ones across and the record lists them in a region.
 * Delete is refused while someone holds the role.
 */
export const roleCrud = makeEntityCrud(Role, {
  useAdapters: useRoleAdapters,
  basePath: ROLES_PATH,
  catalogKey: 'role',
  repository: 'rest',
  metadata: 'metadata',
  useCases: 'useCases',
  hiddenFields: ['id', 'organizationId', 'permissions'],
  useListView: () => ROLE_LIST_VIEW,
  delete: 'confirm',
  verbForms: { [ROLE_PERMISSIONS_FORM]: RolePermissionsForm },
  regions: record => [
    <RolePermissionsRegion key="permissions" record={record} />,
  ],
});

export const RoleListPage = roleCrud.ListPage;
export const RoleSingleViewPage = roleCrud.SingleViewPage;
