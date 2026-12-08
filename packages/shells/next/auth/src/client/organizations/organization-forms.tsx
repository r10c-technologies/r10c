'use client';

import type { EntityVerbFormProps } from '@entifix/next-shell';
import {
  Alert,
  Checkbox,
  Stack,
  Text,
  TextInput,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { MODULES } from '@r10c/business-ts-authz-grants';
import type { Organization } from '@r10c/business-ts-party-management';
import { useState } from 'react';

import { failedResponse } from '../failed-response';
import { useAsyncResource } from '../use-async-resource';

/** The names the organization's verbs declare their forms under. */
export const ENTITLEMENTS_FORM = 'organization-entitlements';
export const SUSPENSION_FORM = 'organization-suspension';
export const ADMIN_INVITATION_FORM = 'organization-admin-invitation';

/** One module as a checkbox, labelled as the Módulos screen names it. */
export function ModuleChoices({
  idPrefix,
  chosen,
  onChange,
}: {
  readonly idPrefix: string;
  readonly chosen: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  const t = useT('r10c');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-step--1 font-semibold">
        {t('auth.shops.modules')}
      </legend>
      {MODULES.map(({ domain }) => (
        <Checkbox
          key={domain}
          id={`${idPrefix}-${domain}`}
          data-testid={`module-${domain}`}
          label={t(`auth.modules.names.${domain}`)}
          checked={chosen.includes(domain)}
          onChange={event =>
            onChange(
              event.currentTarget.checked
                ? [...chosen, domain]
                : chosen.filter(one => one !== domain),
            )
          }
        />
      ))}
    </fieldset>
  );
}

/**
 * The modules a shop has, read now from auth-service: an organization record
 * does not carry them, and the token of whoever is looking states their own.
 */
const useShopModules = (organizationId: string) =>
  useAsyncResource(`shop-modules:${organizationId}`, async () => {
    const response = await fetch(
      `/api/organization/${encodeURIComponent(organizationId)}/entitlement`,
      { cache: 'no-store' },
    );
    if (!response.ok) throw await failedResponse(response);
    return ((await response.json()) as { domains: readonly string[] }).domains;
  });

/**
 * What `set-entitlements` asks for (ADR 0097): every module the shop has
 * after the change. Its members are signed out, so the next session carries
 * what was chosen here. The choices appear only once the shop's modules are
 * read, and start from them: a tick made before then, or a read that failed,
 * would otherwise submit a list that silently drops the modules it never saw.
 */
export function EntitlementsForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Organization>) {
  const t = useT('r10c');
  const stored = useShopModules(String(record.id));
  const [chosen, setChosen] = useState<readonly string[] | undefined>();
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        if (stored.data === undefined) return;
        submit({ domains: [...(chosen ?? stored.data)] });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('auth.shops.entitlementsHint')}</Text>
        {stored.isLoading ? (
          <Text muted>{t('auth.shops.modulesLoading')}</Text>
        ) : stored.data === undefined ? (
          <Alert tone="danger">{t('auth.shops.modulesUnreadable')}</Alert>
        ) : (
          <ModuleChoices
            idPrefix={formId}
            chosen={chosen ?? stored.data}
            onChange={setChosen}
          />
        )}
      </Stack>
    </form>
  );
}

/**
 * What `suspend` asks for: why. The reason stays on the record, beside the
 * status, for whoever reinstates the shop.
 */
export function SuspensionForm({
  formId,
  submit,
}: EntityVerbFormProps<Organization>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const [reason, setReason] = useState('');
  const id = `${formId}-reason`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ reason });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('auth.shops.suspendHint')}</Text>
        <label htmlFor={id} className="text-step--1 font-semibold">
          {translateKey('entity:organization.fields.statusReason')}
        </label>
        <TextInput
          id={id}
          required
          autoComplete="off"
          value={reason}
          onChange={event => setReason(event.currentTarget.value)}
        />
      </Stack>
    </form>
  );
}

/**
 * An invitee's address and name, the two things an invitation needs; the
 * name is labelled for who is invited — an admin, or a member of staff.
 */
export function AdminFields({
  idPrefix,
  email,
  displayName,
  onEmail,
  onDisplayName,
  nameLabel,
}: {
  readonly idPrefix: string;
  readonly nameLabel?: string;
  readonly email: string;
  readonly displayName: string;
  readonly onEmail: (value: string) => void;
  readonly onDisplayName: (value: string) => void;
}) {
  const t = useT('r10c');
  return (
    <>
      <label
        htmlFor={`${idPrefix}-email`}
        className="text-step--1 font-semibold"
      >
        {t('auth.fields.email')}
      </label>
      <TextInput
        id={`${idPrefix}-email`}
        type="email"
        required
        autoComplete="off"
        value={email}
        onChange={event => onEmail(event.currentTarget.value)}
      />
      <label
        htmlFor={`${idPrefix}-name`}
        className="text-step--1 font-semibold"
      >
        {nameLabel ?? t('auth.shops.adminName')}
      </label>
      <TextInput
        id={`${idPrefix}-name`}
        required
        autoComplete="off"
        value={displayName}
        onChange={event => onDisplayName(event.currentTarget.value)}
      />
    </>
  );
}

/**
 * What `invite-admin` asks for. The same address again re-sends the
 * invitation, which is how one that never arrived is repaired.
 */
export function AdminInvitationForm({
  formId,
  submit,
}: EntityVerbFormProps<Organization>) {
  const t = useT('r10c');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ email, displayName });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('auth.shops.inviteHint')}</Text>
        <AdminFields
          idPrefix={formId}
          email={email}
          displayName={displayName}
          onEmail={setEmail}
          onDisplayName={setDisplayName}
        />
      </Stack>
    </form>
  );
}
