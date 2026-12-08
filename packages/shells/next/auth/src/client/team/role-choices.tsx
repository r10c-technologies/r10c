'use client';

import { Alert, Checkbox, Text, useT } from '@entifix/react-controls';

import { toggled, useShopRoles } from './shop-reads';

/** The shop's roles as checkboxes: which of them someone holds. */
export function RoleChoices({
  idPrefix,
  chosen,
  onChange,
}: {
  readonly idPrefix: string;
  readonly chosen: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  const t = useT('r10c');
  const roles = useShopRoles();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-step--1 font-semibold">
        {t('auth.team.roles')}
      </legend>
      {roles.isLoading ? (
        <Text muted>{t('auth.team.rolesLoading')}</Text>
      ) : roles.data === undefined ? (
        <Alert tone="danger">{t('auth.team.rolesUnreadable')}</Alert>
      ) : roles.data.length === 0 ? (
        <Text muted>{t('auth.team.noRoles')}</Text>
      ) : (
        roles.data.map(role => (
          <Checkbox
            key={role.id}
            id={`${idPrefix}-${role.id}`}
            data-testid={`role-choice-${role.id}`}
            label={role.name}
            checked={chosen.includes(role.id)}
            onChange={event =>
              onChange(toggled(chosen, role.id, event.currentTarget.checked))
            }
          />
        ))
      )}
    </fieldset>
  );
}
