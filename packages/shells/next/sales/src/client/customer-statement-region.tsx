'use client';

import { useLocaleHref } from '@entifix/next-shell';
import {
  Alert,
  Button,
  ButtonLink,
  Card,
  Cluster,
  Money,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import {
  AgingBuckets,
  type Customer,
} from '@r10c/business-ts-sales-management';
import { useEffect, useState } from 'react';

import { customerStatementPrintPath } from '../sales-surfaces';
import type { CustomerStatement } from './client-types';
import { useSalesAdapters } from './sales-context';

/** One read's answer, kept with the attempt it answered. */
interface Read {
  readonly attempt: number;
  readonly statement: CustomerStatement | undefined;
}

/**
 * A customer's account on their record page (ADR 0088 §6): what they owe,
 * what they may still buy on account, how old the debt is, and every line
 * that moved it — the statement a vendor reads out at the counter. A failed
 * read says so and offers a retry, never an empty statement that reads as
 * "owes nothing".
 */
export function CustomerStatementRegion({
  customer,
}: {
  readonly customer: Customer;
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { statementOf } = useSalesAdapters();
  const withLocale = useLocaleHref();
  const customerId = String(customer.id);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Read | undefined>();
  useEffect(() => {
    let live = true;
    void statementOf(customerId).then(statement => {
      if (live) setAnswer({ attempt, statement });
    });
    return () => {
      live = false;
    };
  }, [attempt, customerId, statementOf]);
  const loading = answer?.attempt !== attempt;
  const statement = loading ? undefined : answer.statement;

  return (
    <section
      aria-labelledby="customer-statement-title"
      data-testid="customer-statement"
    >
      <Card>
        <Stack gap="s">
          <Cluster gap="xs" justify="between" align="center">
            <h2
              id="customer-statement-title"
              className="text-step-1 font-semibold"
            >
              {t('sales.customer.statement.title')}
            </h2>
            {/* A page of its own, so the browser prints the statement and
                nothing around it — or saves it as PDF (ADR 0088 §9). */}
            <ButtonLink
              variant="secondary"
              size="sm"
              href={withLocale(customerStatementPrintPath(customerId))}
              target="_blank"
              rel="noopener"
            >
              {t('sales.customer.statement.print')}
            </ButtonLink>
          </Cluster>
          {loading ? (
            <Text muted>{t('sales.customer.statement.loading')}</Text>
          ) : statement === undefined ? (
            <Alert tone="danger">
              <Stack gap="xs">
                <Text>{t('sales.customer.statement.failed')}</Text>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setAttempt(current => current + 1)}
                >
                  {t('sales.customer.statement.retry')}
                </Button>
              </Stack>
            </Alert>
          ) : (
            <CustomerStatementBody
              statement={statement}
              locale={locale}
              t={t}
              translateKey={translateKey}
            />
          )}
        </Stack>
      </Card>
    </section>
  );
}

/** The statement itself, on the record page and on paper alike. */
export function CustomerStatementBody({
  statement,
  locale,
  t,
  translateKey,
}: {
  readonly statement: CustomerStatement;
  readonly locale: string;
  readonly t: ReturnType<typeof useT>;
  readonly translateKey: (key: string) => string;
}) {
  const money = (amount: number) => (
    <Money
      amount={amount}
      currency={statement.currency}
      unit="minor"
      locale={locale}
    />
  );
  if (statement.currency === '')
    return (
      <Text data-testid="customer-statement-closed">
        {t('sales.customer.statement.closed')}
      </Text>
    );
  return (
    <Stack gap="s">
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-s gap-y-3xs">
        {statement.balance < 0 ? (
          // Below zero the vendor holds the customer's money: a deposit, or
          // what a return left (ADR 0089 §6).
          <>
            <dt>{t('sales.customer.statement.credit')}</dt>
            <dd className="m-0" data-testid="customer-statement-credit">
              {money(-statement.balance)}
            </dd>
          </>
        ) : (
          <>
            <dt>{translateKey('entity:customer-account.fields.balance')}</dt>
            <dd className="m-0" data-testid="customer-statement-balance">
              {money(statement.balance)}
            </dd>
          </>
        )}
        <dt>{translateKey('entity:customer-account.fields.creditLimit')}</dt>
        <dd className="m-0">{money(statement.creditLimit)}</dd>
        <dt>{t('sales.customer.statement.available')}</dt>
        <dd className="m-0" data-testid="customer-statement-available">
          {money(statement.available)}
        </dd>
        {statement.overdue > 0 ? (
          // Past its due date by the customer's terms (ADR 0091 §2).
          <>
            <dt>{t('sales.customer.statement.overdue')}</dt>
            <dd className="m-0" data-testid="customer-statement-overdue">
              {money(statement.overdue)}
            </dd>
          </>
        ) : null}
        {statement.interestOpen > 0 ? (
          <>
            <dt>
              {translateKey('entity:customer-account.fields.interestOpen')}
            </dt>
            <dd className="m-0" data-testid="customer-statement-interest">
              {money(statement.interestOpen)}
            </dd>
          </>
        ) : null}
      </dl>
      <h3 className="text-step-0 font-semibold">
        {t('sales.customer.statement.aging')}
      </h3>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-s gap-y-3xs">
        {AgingBuckets.map(bucket => (
          <div key={bucket} className="contents">
            <dt>{t(`sales.customer.statement.buckets.${bucket}`)}</dt>
            <dd className="m-0" data-testid={`customer-aging-${bucket}`}>
              {money(statement.aging[bucket])}
            </dd>
          </div>
        ))}
      </dl>
      <h3 className="text-step-0 font-semibold">
        {t('sales.customer.statement.movements')}
      </h3>
      {statement.movements.length === 0 ? (
        <Text muted>{t('sales.customer.statement.empty')}</Text>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3xs p-0">
          {statement.movements.map(movement => (
            <li key={movement.id} data-testid="customer-statement-line">
              <Text>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                }).format(new Date(movement.recordedAt))}{' '}
                —{' '}
                {translateKey(
                  `entity:account-movement.values.kind.${movement.kind}`,
                )}
                {movement.orderNumber === undefined
                  ? null
                  : ` ${movement.orderNumber}`}
                {movement.reference === undefined
                  ? null
                  : ` (${movement.reference})`}{' '}
                — {money(movement.amount)}
              </Text>
            </li>
          ))}
        </ul>
      )}
    </Stack>
  );
}
