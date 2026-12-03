import { formattingLocale, type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Alert,
  Card,
  Cluster,
  HeadingOne,
  HeadingTwo,
  Money,
  Stack,
  SubmitButton,
  Text,
} from '@entifix/react-controls/primitives';
import { redirect } from 'next/navigation';

import { unlinkVendor } from '../account/account-actions';
import { readBuyerStatement } from '../account/account-reads';
import { readBuyerSession } from '../account/buyer-session';
import { storePaths } from '../routing/paths';
import { StoreLink } from '../routing/store-link';
import { shopSignInHref } from './account-page';
import { StoreShell } from './store-shell';

/**
 * A buyer's statement with one vendor (ADR 0093 §5), the one the vendor
 * prints: the balance, the limit, what is overdue and every movement — and the
 * way to stop buying on account there, which leaves the debt owed.
 */
export async function AccountCreditPage({
  locale,
  vendorId,
}: {
  readonly locale: Locale;
  readonly vendorId: string;
}) {
  const t = getServerTFor(locale, 'r10c');
  const tEntity = getServerTFor(locale, 'entity');
  const buyer = await readBuyerSession();
  if (!buyer.signedIn)
    redirect(
      shopSignInHref(localeHref(locale, storePaths.accountCredit(vendorId))),
    );
  const seller =
    buyer.accounts.find(account => account.vendorId === vendorId)?.vendorName ??
    vendorId;
  const statement = await readBuyerStatement(buyer.token, vendorId);
  const date = new Intl.DateTimeFormat(formattingLocale(locale), {
    dateStyle: 'medium',
  });
  const money = (amount: number, currency: string) => (
    <Money amount={amount} currency={currency} unit="minor" locale={locale} />
  );

  return (
    <StoreShell locale={locale}>
      <Stack gap="l">
        <HeadingOne>
          {t('storefront.account.statement.heading', { seller })}
        </HeadingOne>
        {statement === undefined ? (
          <Alert tone="warning" data-testid="statement-failed">
            {t('storefront.account.statement.failed')}
          </Alert>
        ) : (
          <>
            <Card>
              <Cluster gap="m" data-testid="statement-summary">
                <Text>
                  {t('storefront.account.credit.balance')}
                  {': '}
                  {money(statement.balance, statement.currency)}
                </Text>
                <Text>
                  {t('storefront.account.statement.creditLimit')}
                  {': '}
                  {money(statement.creditLimit, statement.currency)}
                </Text>
                <Text>
                  {t('storefront.account.credit.available')}
                  {': '}
                  {money(statement.available, statement.currency)}
                </Text>
                <Text>
                  {t('storefront.account.statement.overdue')}
                  {': '}
                  {money(statement.overdue, statement.currency)}
                </Text>
                <Text tone="muted">
                  {t('storefront.account.statement.termDays', {
                    days: statement.termDays,
                  })}
                </Text>
              </Cluster>
            </Card>
            <Stack gap="s">
              <HeadingTwo>
                {t('storefront.account.statement.movements')}
              </HeadingTwo>
              {statement.movements.length === 0 ? (
                <Text tone="muted">
                  {t('storefront.account.statement.empty')}
                </Text>
              ) : (
                <ul
                  className="m-0 flex list-none flex-col gap-2xs p-0"
                  data-testid="statement-movements"
                >
                  {statement.movements.map(movement => (
                    <li key={movement.id}>
                      <Cluster justify="between" gap="s">
                        <Text>
                          {date.format(new Date(movement.recordedAt))}
                          {' · '}
                          {tEntity(
                            `account-movement.values.kind.${movement.kind}`,
                          )}
                          {movement.orderNumber === undefined
                            ? null
                            : ` · ${movement.orderNumber}`}
                        </Text>
                        <Text>{money(movement.amount, movement.currency)}</Text>
                      </Cluster>
                    </li>
                  ))}
                </ul>
              )}
            </Stack>
          </>
        )}

        <Card>
          <form action={unlinkVendor} data-testid="statement-unlink">
            <Stack gap="s">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="vendorId" value={vendorId} />
              <Text tone="muted">
                {t('storefront.account.statement.unlinkHint')}
              </Text>
              <Cluster gap="s">
                <SubmitButton variant="secondary">
                  {t('storefront.account.statement.unlink')}
                </SubmitButton>
              </Cluster>
            </Stack>
          </form>
        </Card>

        <StoreLink locale={locale} href={storePaths.account()}>
          {t('storefront.account.statement.back')}
        </StoreLink>
      </Stack>
    </StoreShell>
  );
}
