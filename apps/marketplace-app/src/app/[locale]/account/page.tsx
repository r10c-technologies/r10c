import { getServerTFor } from '@entifix/i18n';
import { SignOutButton } from '@r10c/shells-next-auth/sign-out';
import { AccountPage } from '@r10c/shells-next-marketplace/routes/account';
import type { Metadata } from 'next';

import { requireLocale } from '../locale-param';

/**
 * Mi cuenta (ADR 0093 §5). Blocking, like every page on a buyer's way to an
 * order (#725): it reads one person's session and must render without script.
 */
export const instant = false;

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AccountRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly locale: string }>;
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}) {
  const locale = await requireLocale(params);
  const query = await searchParams;
  const linked = query?.['linked'];
  const unlinked = query?.['unlinked'];
  const receipt = query?.['receipt'];
  const t = getServerTFor(locale, 'r10c');

  return (
    <AccountPage
      locale={locale}
      signOut={
        <SignOutButton
          label={t('storefront.account.signOut')}
          fallback={`/${locale}`}
        />
      }
      {...(typeof linked === 'string' ? { linked } : {})}
      {...(typeof unlinked === 'string' ? { unlinked } : {})}
      {...(receipt === 'closed' || receipt === 'failed' ? { receipt } : {})}
    />
  );
}
