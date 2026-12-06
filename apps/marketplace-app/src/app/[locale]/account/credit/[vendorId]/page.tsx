import { AccountCreditPage } from '@r10c/shells-next-marketplace/routes/account-credit';
import type { Metadata } from 'next';

import { requireLocale } from '../../../locale-param';

/** A buyer's statement with one vendor (ADR 0093 §5). Blocking, per #725. */
export const instant = false;

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AccountCreditRoute({
  params,
}: {
  readonly params: Promise<{
    readonly locale: string;
    readonly vendorId: string;
  }>;
}) {
  const { vendorId } = await params;
  return (
    <AccountCreditPage
      locale={await requireLocale(params)}
      vendorId={decodeURIComponent(vendorId)}
    />
  );
}
