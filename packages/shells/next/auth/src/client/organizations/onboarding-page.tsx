'use client';

import { type EntifixFailure, foldText } from '@entifix/core';
import { useLocaleHref } from '@entifix/next-shell';
import {
  Alert,
  Button,
  ButtonLink,
  Cluster,
  HeadingOne,
  Stack,
  Text,
  TextInput,
  useErrorMessage,
  useT,
} from '@entifix/react-controls';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { failedResponse } from '../failed-response';
import { ORGANIZATIONS_PATH } from './organization-crud';
import { AdminFields, ModuleChoices } from './organization-forms';

/** A slug from a name: lower case, ASCII, words joined by `-`. */
export const slugOf = (name: string): string =>
  foldText(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

/**
 * Open a shop (ADR 0097): its name, the slug it is addressed by, the modules
 * it is provisioned for and its first admin, who is mailed an invitation by
 * the identity provider. One submit; the service checks everything before it
 * creates anybody, and a second click is refused by the slug the first one
 * took.
 */
export function OnboardingPage() {
  const t = useT('r10c');
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const withLocale = useLocaleHref();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string | undefined>();
  const [domains, setDomains] = useState<readonly string[]>([]);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<EntifixFailure | undefined>();
  const effectiveSlug = slug ?? slugOf(name);

  const submit = async () => {
    setIsSaving(true);
    setFailure(undefined);
    const response = await fetch('/api/organization/onboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        slug: effectiveSlug,
        domains,
        adminEmail: email,
        adminDisplayName: displayName,
      }),
    });
    setIsSaving(false);
    if (!response.ok) {
      setFailure(await failedResponse(response));
      return;
    }
    const opened = (await response.json()) as { organizationId: string };
    router.push(
      withLocale(
        `${ORGANIZATIONS_PATH}/${encodeURIComponent(opened.organizationId)}`,
      ),
    );
  };

  return (
    <form
      data-testid="organization-onboarding"
      onSubmit={event => {
        event.preventDefault();
        void submit();
      }}
    >
      <Stack gap="m">
        <HeadingOne>{t('auth.shops.onboardTitle')}</HeadingOne>
        <Text muted>{t('auth.shops.onboardHint')}</Text>
        <label htmlFor="onboarding-name" className="text-step--1 font-semibold">
          {t('auth.shops.name')}
        </label>
        <TextInput
          id="onboarding-name"
          required
          autoComplete="off"
          value={name}
          onChange={event => setName(event.currentTarget.value)}
        />
        <label htmlFor="onboarding-slug" className="text-step--1 font-semibold">
          {t('auth.shops.slug')}
        </label>
        {/* Left empty, the slug is the name's: shown as the placeholder. */}
        <TextInput
          id="onboarding-slug"
          autoComplete="off"
          placeholder={slugOf(name)}
          value={slug ?? ''}
          onChange={event =>
            setSlug(
              event.currentTarget.value === ''
                ? undefined
                : event.currentTarget.value,
            )
          }
        />
        <ModuleChoices
          idPrefix="onboarding"
          chosen={domains}
          onChange={setDomains}
        />
        <AdminFields
          idPrefix="onboarding-admin"
          email={email}
          displayName={displayName}
          onEmail={setEmail}
          onDisplayName={setDisplayName}
        />
        {failure === undefined ? null : (
          <Alert tone="danger" data-testid="onboarding-failure">
            {errorMessage(failure)}
          </Alert>
        )}
        <Cluster gap="s">
          <Button type="submit" disabled={isSaving}>
            {t('auth.shops.onboardSubmit')}
          </Button>
          <ButtonLink variant="secondary" href={withLocale(ORGANIZATIONS_PATH)}>
            {t('auth.shops.cancel')}
          </ButtonLink>
        </Cluster>
      </Stack>
    </form>
  );
}
