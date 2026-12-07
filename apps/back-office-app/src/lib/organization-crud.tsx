'use client';

import { useT } from '@entifix/react-controls';
import { makeOrganizationCrud, ReadinessItem } from '@r10c/shells-next-auth';
import { useAgreementOnFile } from '@r10c/shells-next-settlement';

/**
 * Whether the shop has commission terms on file: settlement's fact, on the
 * auth shell's readiness list. Composed here because only the host may pass
 * one shell's region into another's page (ADR 0077).
 */
function AgreementReadiness({ vendorId }: { readonly vendorId: string }) {
  const t = useT('r10c');
  const onFile = useAgreementOnFile(vendorId);
  return onFile === undefined ? null : (
    <ReadinessItem
      testId="readiness-agreement"
      done={onFile}
      label={t('auth.shops.agreement')}
    />
  );
}

/** The Organizaciones master, with settlement's line on its readiness list. */
export const organizationCrud = makeOrganizationCrud(vendorId => (
  <AgreementReadiness vendorId={vendorId} />
));

export const OrganizationListPage = organizationCrud.ListPage;
export const OrganizationSingleViewPage = organizationCrud.SingleViewPage;
