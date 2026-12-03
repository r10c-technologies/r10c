import { getServerT } from '@entifix/next-i18n/server';
import { ExternalLink, Stack, Text } from '@entifix/react-controls/primitives';
import { SignOutButton } from '@r10c/shells-next-auth';

const STOREFRONT_URL = process.env['STOREFRONT_URL'] ?? 'http://localhost:3000';

/**
 * What a buyer's session sees here instead of the workspace (ADR 0093): where
 * they are, where their account lives, and the way out.
 */
export async function StoreAccountNotice() {
  const t = await getServerT('app');
  return (
    <main
      id="main"
      className="mx-auto max-w-prose p-l"
      data-testid="store-account-notice"
    >
      <Stack gap="m">
        <h1 className="text-step-2 font-semibold">
          {t('admin.buyerSession.heading')}
        </h1>
        <Text>{t('admin.buyerSession.body')}</Text>
        <ExternalLink href={STOREFRONT_URL}>
          {t('admin.buyerSession.toStore')}
        </ExternalLink>
        <div>
          <SignOutButton label={t('admin.buyerSession.signOut')} />
        </div>
      </Stack>
    </main>
  );
}
