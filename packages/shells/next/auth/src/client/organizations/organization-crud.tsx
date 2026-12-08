'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud, useLocaleHref } from '@entifix/next-shell';
import {
  ButtonLink,
  EntityTableToolbar,
  HeadingTwo,
  Stack,
  Text,
  useT,
} from '@entifix/react-controls';
import { Organization } from '@r10c/business-ts-party-management';
import type { ReactNode } from 'react';

import { CrossingEntryRegion } from '../crossings/crossing-entry';
import { useOrganizationAdapters } from './organization-adapters';
import {
  ADMIN_INVITATION_FORM,
  AdminInvitationForm,
  ENTITLEMENTS_FORM,
  EntitlementsForm,
  SUSPENSION_FORM,
  SuspensionForm,
} from './organization-forms';

/**
 * The list shows what tells shops apart and whether each is selling; the
 * fiscal and contact members are the shop's own settings, on the record.
 * Module scope, so the hook answers one object.
 */
const ORGANIZATION_LIST_VIEW = {
  hiddenColumns: [
    'id',
    'legalName',
    'taxRegime',
    'establishmentCode',
    'acceptsPaymentLink',
    'whatsappNumber',
    'statusReason',
  ],
} as const;

/** Where the list lives and where a shop is opened. */
export const ORGANIZATIONS_PATH = '/organizations';
export const ONBOARDING_PATH = '/organizations/new';

/** The way into onboarding, on the list: a plain link, so it opens a tab. */
export function OnboardingLink() {
  const t = useT('r10c');
  const withLocale = useLocaleHref();
  return (
    <ButtonLink
      variant="secondary"
      size="sm"
      href={withLocale(ONBOARDING_PATH)}
      data-testid="organization-onboard"
    >
      {t('auth.shops.onboard')}
    </ButtonLink>
  );
}

/**
 * ⚠️ `EntityTableToolbar` itself, never a component that renders one:
 * `EntityTable` sorts its slots by component identity.
 */
const toolbar = (
  <EntityTableToolbar>
    <OnboardingLink />
  </EntityTableToolbar>
);

/** One line of the readiness list: what it is, and whether it is done. */
export function ReadinessItem({
  done,
  label,
  testId,
}: {
  readonly done: boolean;
  readonly label: string;
  readonly testId: string;
}) {
  const t = useT('r10c');
  return (
    <Text data-testid={testId} data-done={done ? 'true' : 'false'}>
      {t(done ? 'auth.shops.done' : 'auth.shops.pending', { label })}
    </Text>
  );
}

/**
 * What a shop still lacks before it sells (ADR 0097): its fiscal identity,
 * which its own admin states and without which the storefront never shows it,
 * and whatever the host adds — the commission agreement is settlement's, so
 * the host passes that region in rather than this shell reading another
 * slice (ADR 0077).
 */
export function ReadinessRegion({
  record,
  extra,
}: {
  readonly record: Organization;
  readonly extra?: ReactNode;
}) {
  const t = useT('r10c');
  return (
    <section aria-labelledby="organization-readiness">
      <Stack gap="s">
        <HeadingTwo id="organization-readiness">
          {t('auth.shops.readiness')}
        </HeadingTwo>
        <ReadinessItem
          testId="readiness-fiscal"
          done={record.taxId.trim() !== ''}
          label={t('auth.shops.fiscalIdentity')}
        />
        {extra}
      </Stack>
    </section>
  );
}

/**
 * The operator's Organizaciones master (ADR 0097): every shop, its status,
 * and the lifecycle verbs on each record. Nothing is saved generically — the
 * descriptor offers no Save and no Delete — so the form is read-only and
 * every change is a verb with a form of its own.
 *
 * A factory because one region is the host's: `readinessExtra` renders under
 * the shell's own readiness lines, for what another slice knows.
 */
export const makeOrganizationCrud = (
  readinessExtra?: (organizationId: string) => ReactNode,
): EntityCrud<Organization> =>
  makeEntityCrud(Organization, {
    useAdapters: useOrganizationAdapters,
    basePath: ORGANIZATIONS_PATH,
    catalogKey: 'organization',
    repository: 'organizationRest',
    metadata: 'metadata',
    useCases: 'organizationUseCases',
    hiddenFields: ['id'],
    useListView: () => ORGANIZATION_LIST_VIEW,
    verbForms: {
      [ENTITLEMENTS_FORM]: EntitlementsForm,
      [SUSPENSION_FORM]: SuspensionForm,
      [ADMIN_INVITATION_FORM]: AdminInvitationForm,
    },
    regions: record => [
      <ReadinessRegion
        key="readiness"
        record={record}
        extra={readinessExtra?.(String(record.id))}
      />,
      // The operator's way into the shop (ADR 0012). A closed shop is
      // refused by auth-service; the form is not offered for one at all.
      ...(record.status === 'active'
        ? [
            <CrossingEntryRegion
              key="crossing"
              organizationId={String(record.id)}
            />,
          ]
        : []),
    ],
    toolbar,
  });
