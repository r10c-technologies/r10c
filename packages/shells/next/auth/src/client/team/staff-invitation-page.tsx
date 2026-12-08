'use client';

import type { EntifixFailure } from '@entifix/core';
import { useLocaleHref } from '@entifix/next-shell';
import {
  Alert,
  Button,
  ButtonLink,
  Cluster,
  HeadingOne,
  Stack,
  Text,
  useErrorMessage,
  useT,
} from '@entifix/react-controls';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { failedResponse } from '../failed-response';
import { AdminFields } from '../organizations/organization-forms';
import { TEAM_PATH } from './membership-crud';
import { RoleChoices } from './role-choices';
import { useActiveShop } from './shop-reads';

/**
 * Invitar personal (ADR 0098): a shop's admin invites someone to its staff,
 * holding the roles chosen here. The shop is the one the admin acts for —
 * auth-service refuses any other — and an address already on another rung
 * is refused rather than moved.
 */
export function StaffInvitationPage() {
  const t = useT('r10c');
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const withLocale = useLocaleHref();
  const shop = useActiveShop();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roleIds, setRoleIds] = useState<readonly string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<EntifixFailure | undefined>();

  const submit = async (organizationId: string) => {
    setIsSaving(true);
    setFailure(undefined);
    const response = await fetch(
      `/api/organization/${encodeURIComponent(organizationId)}/invite-staff`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, displayName, roleIds }),
      },
    );
    setIsSaving(false);
    if (!response.ok) {
      setFailure(await failedResponse(response));
      return;
    }
    router.push(withLocale(TEAM_PATH));
  };

  return (
    <form
      data-testid="staff-invitation"
      onSubmit={event => {
        event.preventDefault();
        if (shop.data !== undefined) void submit(shop.data.organizationId);
      }}
    >
      <Stack gap="m">
        <HeadingOne>{t('auth.team.inviteTitle')}</HeadingOne>
        <Text muted>{t('auth.team.inviteHint')}</Text>
        <AdminFields
          idPrefix="staff-invitation"
          email={email}
          displayName={displayName}
          onEmail={setEmail}
          onDisplayName={setDisplayName}
          nameLabel={t('auth.team.staffName')}
        />
        <RoleChoices
          idPrefix="staff-invitation-role"
          chosen={roleIds}
          onChange={setRoleIds}
        />
        {shop.error === undefined ? null : (
          <Alert tone="danger">{t('auth.team.shopUnreadable')}</Alert>
        )}
        {failure === undefined ? null : (
          <Alert tone="danger" data-testid="staff-invitation-failure">
            {errorMessage(failure)}
          </Alert>
        )}
        <Cluster gap="s">
          <Button type="submit" disabled={isSaving || shop.data === undefined}>
            {t('auth.team.inviteSubmit')}
          </Button>
          <ButtonLink variant="secondary" href={withLocale(TEAM_PATH)}>
            {t('auth.shops.cancel')}
          </ButtonLink>
        </Cluster>
      </Stack>
    </form>
  );
}
