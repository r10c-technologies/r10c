import { AccountLinkPage } from '@r10c/shells-next-marketplace/routes/account-link';
import type { Metadata } from 'next';

import { requireLocale } from '../../locale-param';

/**
 * Where a vendor's mailed invitation lands (ADR 0093 §3). The token rides the
 * query string, which the edge never logs, and only the page's post spends
 * it; `strict-origin` keeps it out of any referrer.
 */
export const instant = false;

export const metadata: Metadata = {
  referrer: 'strict-origin',
  robots: { index: false, follow: false },
};

export default async function AccountLinkRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly locale: string }>;
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}) {
  const query = await searchParams;
  const vendorId = query?.['v'];
  const token = query?.['t'];
  return (
    <AccountLinkPage
      locale={await requireLocale(params)}
      {...(typeof vendorId === 'string' ? { vendorId } : {})}
      {...(typeof token === 'string' ? { token } : {})}
      failed={query?.['failed'] === '1'}
    />
  );
}
