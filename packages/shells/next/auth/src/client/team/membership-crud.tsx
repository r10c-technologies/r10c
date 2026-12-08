'use client';

import {
  type EntityVerbFormProps,
  makeEntityCrud,
  useLocaleHref,
} from '@entifix/next-shell';
import {
  ButtonLink,
  EntityTableToolbar,
  Stack,
  Text,
  useT,
} from '@entifix/react-controls';
import { Membership } from '@r10c/business-ts-access-management';
import { useState } from 'react';

import { useMembershipAdapters } from './access-adapters';
import { RoleChoices } from './role-choices';

/** Where a shop's staff is listed, and where one is invited. */
export const TEAM_PATH = '/team';
export const STAFF_INVITATION_PATH = '/team/invite';

/** The name the `assign-roles` verb declares its form under. */
export const MEMBERSHIP_ROLES_FORM = 'membership-roles';

/** The way into an invitation, on the list: a plain link, so it opens a tab. */
export function StaffInvitationLink() {
  const t = useT('r10c');
  const withLocale = useLocaleHref();
  return (
    <ButtonLink
      variant="secondary"
      size="sm"
      href={withLocale(STAFF_INVITATION_PATH)}
      data-testid="team-invite"
    >
      {t('auth.team.invite')}
    </ButtonLink>
  );
}

/**
 * ⚠️ `EntityTableToolbar` itself, never a component that renders one:
 * `EntityTable` sorts its slots by component identity.
 */
const toolbar = (
  <EntityTableToolbar>
    <StaffInvitationLink />
  </EntityTableToolbar>
);

/** What `assign-roles` asks for: every role the member holds after it. */
export function MembershipRolesForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Membership>) {
  const t = useT('r10c');
  const [chosen, setChosen] = useState<readonly string[]>(record.roleIds);
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ roleIds: [...chosen] });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('auth.team.assignHint')}</Text>
        <RoleChoices idPrefix={formId} chosen={chosen} onChange={setChosen} />
      </Stack>
    </form>
  );
}

const TEAM_LIST_VIEW = {
  hiddenColumns: ['id', 'partyId', 'organizationId', 'roleIds', 'isDefault'],
} as const;

/**
 * Equipo (ADR 0098): the people of the caller's shop and which of its roles
 * each holds. Nothing here is saved generically — a membership is written by
 * an invitation and its roles by `assign-roles`.
 */
export const membershipCrud = makeEntityCrud(Membership, {
  useAdapters: useMembershipAdapters,
  basePath: TEAM_PATH,
  catalogKey: 'membership',
  repository: 'rest',
  metadata: 'metadata',
  useCases: 'useCases',
  hiddenFields: ['id', 'partyId', 'organizationId', 'isDefault'],
  useListView: () => TEAM_LIST_VIEW,
  verbForms: { [MEMBERSHIP_ROLES_FORM]: MembershipRolesForm },
  toolbar,
});

export const MembershipListPage = membershipCrud.ListPage;
export const MembershipSingleViewPage = membershipCrud.SingleViewPage;
