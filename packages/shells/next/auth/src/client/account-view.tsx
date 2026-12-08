'use client';

import {
  Card,
  HeadingOne,
  Lead,
  Overline,
  Stack,
  Text,
  useT,
} from '@entifix/react-controls';

import type { Principal, Profile } from '../principal-types';

/**
 * Client renderer for the account profile. The layout above already resolved
 * and verified the principal against auth-service, so this only presents it —
 * no design-system control is imported into the server tree.
 */
export function AccountView({
  principal,
  profile = {},
}: {
  principal: Principal | null;
  profile?: Profile;
}) {
  const t = useT('r10c');
  const entity = useT('entity');

  if (principal === null) {
    return (
      <Card>
        <Text muted>{t('auth.account.failed')}</Text>
      </Card>
    );
  }

  return (
    <Stack gap="l">
      <header>
        <Stack gap="2xs">
          <Overline>{t('auth.account.overline')}</Overline>
          <HeadingOne>{t('auth.account.title')}</HeadingOne>
          <Lead>{t('auth.account.subtitle')}</Lead>
        </Stack>
      </header>

      {/*
        Who this is, in words (MVP pre-flight, #697): the ids and the session's
        own id that used to fill this card are the token's, not the person's —
        and a session id is not something to print on a screen.
      */}
      <Card>
        <Stack gap="2xs">
          {profile.displayName === undefined ? null : (
            <Text>
              <strong>{t('auth.account.name')}</strong> {profile.displayName}
            </Text>
          )}
          {profile.email === undefined ? null : (
            <Text>
              <strong>{t('auth.account.email')}</strong> {profile.email}
            </Text>
          )}
          {profile.organizationName === undefined ? null : (
            <Text>
              <strong>{t('auth.account.organization')}</strong>{' '}
              {profile.organizationName}
            </Text>
          )}
          <Text>
            <strong>{t('auth.account.roles')}</strong>{' '}
            {principal.roles.length > 0
              ? principal.roles
                  .map(role => entity(`user-identity.values.role.${role}`))
                  .join(', ')
              : t('auth.account.none')}
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}
