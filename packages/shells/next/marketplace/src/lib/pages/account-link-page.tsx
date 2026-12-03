import { type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Alert,
  ButtonLink,
  Card,
  Cluster,
  HeadingOne,
  Stack,
  SubmitButton,
  Text,
} from '@entifix/react-controls/primitives';

import { redeemInvite } from '../account/account-actions';
import { readBuyerSession } from '../account/buyer-session';
import { storePaths } from '../routing/paths';
import { shopSignInHref } from './account-page';
import { StoreShell } from './store-shell';

/**
 * Where a vendor's mailed invitation lands (ADR 0093 §3). It spends nothing
 * on a `GET` — a mail scanner following the link must not link anybody — and
 * the post redeems it on the signed-in buyer's session. Signed out, it sends
 * the buyer through sign-in and back here, invitation intact.
 */
export async function AccountLinkPage({
  locale,
  vendorId,
  token,
  failed = false,
}: {
  readonly locale: Locale;
  readonly vendorId?: string;
  readonly token?: string;
  readonly failed?: boolean;
}) {
  const t = getServerTFor(locale, 'r10c');
  const complete =
    vendorId !== undefined &&
    vendorId !== '' &&
    token !== undefined &&
    token !== '';
  const buyer = complete ? await readBuyerSession() : { signedIn: false };

  return (
    <StoreShell locale={locale}>
      <Stack gap="l">
        <HeadingOne>{t('storefront.account.link.heading')}</HeadingOne>
        {failed ? (
          <Alert tone="warning" data-testid="link-failed">
            {t('storefront.account.link.failed')}
          </Alert>
        ) : null}
        {!complete ? (
          <Alert tone="warning" data-testid="link-missing">
            {t('storefront.account.link.missing')}
          </Alert>
        ) : (
          <Card>
            <Stack gap="s">
              <Text>{t('storefront.account.link.intro')}</Text>
              {buyer.signedIn ? (
                <form action={redeemInvite} data-testid="link-form">
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="vendorId" value={vendorId} />
                  <input type="hidden" name="token" value={token} />
                  <SubmitButton data-testid="link-accept">
                    {t('storefront.account.link.accept')}
                  </SubmitButton>
                </form>
              ) : (
                <Stack gap="s">
                  <Text tone="muted">
                    {t('storefront.account.link.signInFirst')}
                  </Text>
                  <Cluster gap="s">
                    <ButtonLink
                      href={shopSignInHref(
                        localeHref(
                          locale,
                          storePaths.accountLink({ v: vendorId, t: token }),
                        ),
                      )}
                      data-testid="link-sign-in"
                    >
                      {t('storefront.account.signIn')}
                    </ButtonLink>
                  </Cluster>
                </Stack>
              )}
            </Stack>
          </Card>
        )}
      </Stack>
    </StoreShell>
  );
}
