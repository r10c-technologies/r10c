import { formattingLocale, type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Alert,
  ButtonLink,
  Card,
  Cluster,
  HeadingOne,
  HeadingTwo,
  Money,
  Stack,
  SubmitButton,
  Text,
} from '@entifix/react-controls/primitives';
import type { ReactNode } from 'react';

import { openReceipt } from '../account/account-actions';
import { readBuyerOrders } from '../account/account-reads';
import { readBuyerSession } from '../account/buyer-session';
import { storePaths } from '../routing/paths';
import { StoreLink } from '../routing/store-link';
import { StoreShell } from './store-shell';

/**
 * Where the shop's sign-in starts, coming back to `returnTo` — a path on this
 * origin, which the callback checks again against its allowlist.
 */
export const shopSignInHref = (returnTo: string) =>
  `/api/auth/oidc/start?${new URLSearchParams({ redirect: returnTo }).toString()}`;

/**
 * Mi cuenta (ADR 0093 §5): signed out, the way in; signed in, the buyer's
 * checkouts and every vendor they buy on account from. Per request, never
 * cached — it is one person's records, read on their own session.
 *
 * The sign-out control is the host's to pass: it belongs to the auth shell,
 * and one shell never imports another.
 */
export async function AccountPage({
  locale,
  signOut,
  linked,
  unlinked,
  receipt,
}: {
  readonly locale: Locale;
  readonly signOut: ReactNode;
  /** A vendor whose invitation was just accepted. */
  readonly linked?: string;
  /** A vendor whose link the buyer just ended. */
  readonly unlinked?: string;
  /** Why the receipt the buyer asked to open did not open (#826). */
  readonly receipt?: 'closed' | 'failed';
}) {
  const t = getServerTFor(locale, 'r10c');
  const buyer = await readBuyerSession();

  if (!buyer.signedIn) {
    return (
      <StoreShell locale={locale}>
        <Stack gap="l">
          <HeadingOne>{t('storefront.account.heading')}</HeadingOne>
          <Card>
            <Stack gap="s">
              <Text>{t('storefront.account.signedOut')}</Text>
              <Cluster gap="s">
                <ButtonLink
                  href={shopSignInHref(
                    localeHref(locale, storePaths.account()),
                  )}
                  data-testid="account-sign-in"
                >
                  {t('storefront.account.signIn')}
                </ButtonLink>
              </Cluster>
            </Stack>
          </Card>
        </Stack>
      </StoreShell>
    );
  }

  const orders = await readBuyerOrders(buyer.token);
  const date = new Intl.DateTimeFormat(formattingLocale(locale), {
    dateStyle: 'medium',
  });

  return (
    <StoreShell locale={locale}>
      <Stack gap="l">
        <Cluster justify="between" gap="s">
          <HeadingOne>{t('storefront.account.heading')}</HeadingOne>
          {signOut}
        </Cluster>

        {linked === undefined ? null : (
          <Alert tone="success" data-testid="account-linked">
            {t('storefront.account.credit.linked')}
          </Alert>
        )}
        {unlinked === undefined ? null : (
          <Alert tone="info" data-testid="account-unlinked">
            {t('storefront.account.credit.unlinked')}
          </Alert>
        )}

        {receipt === undefined ? null : (
          <Alert
            tone={receipt === 'closed' ? 'info' : 'warning'}
            data-testid="account-receipt-refused"
          >
            {receipt === 'closed'
              ? t('storefront.account.orders.closed')
              : t('storefront.account.orders.openFailed')}
          </Alert>
        )}

        <Stack gap="s" data-testid="account-credit">
          <HeadingTwo>{t('storefront.account.credit.heading')}</HeadingTwo>
          {buyer.accounts.length === 0 ? (
            <Text tone="muted">{t('storefront.account.credit.empty')}</Text>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-s p-0">
              {buyer.accounts.map(account => {
                const seller = account.vendorName ?? account.vendorId;
                return (
                  <li key={account.vendorId}>
                    <Card>
                      <Stack
                        gap="2xs"
                        data-testid={`account-vendor-${account.vendorId}`}
                      >
                        <Text weight="semibold">{seller}</Text>
                        {account.currency === '' ? null : (
                          <Cluster gap="m">
                            <Text>
                              {t('storefront.account.credit.balance')}
                              {': '}
                              <Money
                                amount={account.balance}
                                currency={account.currency}
                                unit="minor"
                                locale={locale}
                              />
                            </Text>
                            <Text>
                              {t('storefront.account.credit.available')}
                              {': '}
                              <Money
                                amount={account.available}
                                currency={account.currency}
                                unit="minor"
                                locale={locale}
                              />
                            </Text>
                          </Cluster>
                        )}
                        <StoreLink
                          locale={locale}
                          href={storePaths.accountCredit(account.vendorId)}
                        >
                          {t('storefront.account.credit.statement', { seller })}
                        </StoreLink>
                      </Stack>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </Stack>

        <Stack gap="s" data-testid="account-orders">
          <HeadingTwo>{t('storefront.account.orders.heading')}</HeadingTwo>
          {orders === undefined ? (
            <Alert tone="warning">
              {t('storefront.account.orders.failed')}
            </Alert>
          ) : orders.length === 0 ? (
            <Text tone="muted">{t('storefront.account.orders.empty')}</Text>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2xs p-0">
              {orders.map(order => (
                <li key={order.id} data-testid={`account-order-${order.id}`}>
                  <Cluster justify="between" gap="s">
                    <Text>
                      {t('storefront.account.orders.number', {
                        number: order.number,
                      })}
                      {order.placedAt === undefined
                        ? null
                        : ` · ${date.format(new Date(order.placedAt))}`}
                    </Text>
                    <Stack gap="3xs">
                      {order.totals.map(total => (
                        <Text key={total.currency}>
                          <Money
                            amount={total.amount}
                            currency={total.currency}
                            unit="minor"
                            locale={locale}
                          />
                        </Text>
                      ))}
                    </Stack>
                    {/* The receipt opens through a one-time link minted on
                        the buyer's session and redeemed in place (#826). */}
                    <form action={openReceipt}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="groupId" value={order.id} />
                      <SubmitButton
                        variant="secondary"
                        aria-label={t('storefront.account.orders.openLabel', {
                          number: order.number,
                        })}
                      >
                        {t('storefront.account.orders.open')}
                      </SubmitButton>
                    </form>
                  </Cluster>
                </li>
              ))}
            </ul>
          )}
        </Stack>
      </Stack>
    </StoreShell>
  );
}
