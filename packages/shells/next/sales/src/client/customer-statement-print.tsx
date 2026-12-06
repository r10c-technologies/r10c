'use client';

import { EntityRepositoryTag } from '@entifix/business';
import {
  Alert,
  Button,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import type { Customer } from '@r10c/business-ts-sales-management';
import { Effect } from 'effect';
import { useEffect, useState } from 'react';

import type { CustomerStatement } from './client-types';
import { CustomerStatementBody } from './customer-statement-region';
import { useSalesAdapters } from './sales-context';

/** What the page read: the customer and their statement, or that it could not. */
type Read =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | {
      readonly state: 'read';
      readonly customer: Customer;
      readonly statement: CustomerStatement;
    };

/**
 * A customer's statement laid out for paper (ADR 0088 §9): who it is for,
 * as of when, and the statement the record page shows. Its one control prints
 * it — which is also how a browser saves it as PDF — and is itself left off
 * the page it prints. Nothing is generated or stored on the server.
 */
export function CustomerStatementPrint({
  customerId,
}: {
  readonly customerId: string;
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { statementOf, customerRest } = useSalesAdapters();
  const [read, setRead] = useState<Read>({ state: 'loading' });

  useEffect(() => {
    let live = true;
    const customer = Effect.runPromise(
      Effect.flatMap(EntityRepositoryTag, store =>
        store.get<Customer>(customerId),
      ).pipe(Effect.provide(customerRest)),
    ).catch(() => undefined);
    void Promise.all([customer, statementOf(customerId)]).then(
      ([found, statement]) => {
        if (!live) return;
        setRead(
          found === undefined || statement === undefined
            ? { state: 'failed' }
            : { state: 'read', customer: found, statement },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [customerId, customerRest, statementOf]);

  if (read.state === 'loading')
    return <Text muted>{t('sales.customer.statement.loading')}</Text>;
  if (read.state === 'failed')
    return (
      <Alert tone="danger" data-testid="statement-print-failed">
        {t('sales.customer.statement.failed')}
      </Alert>
    );
  const { customer, statement } = read;
  return (
    <>
      {/* The bypass every page offers first (WCAG 2.4.1), though this one has
          no chrome to skip: the keyboard gate holds every screen to it. */}
      <a
        href="#statement"
        className="sr-only focus-ring focus:not-sr-only focus:absolute focus:top-s focus:left-s focus:z-overlay focus:rounded-md focus:bg-surface-elevated focus:px-s focus:py-2xs focus:text-content print:hidden"
      >
        {t('sales.customer.statement.skipToStatement')}
      </a>
      <article
        id="statement"
        tabIndex={-1}
        className="mx-auto flex max-w-3xl flex-col gap-s"
        data-testid="statement-print"
      >
        <Stack gap="2xs">
          <h1 className="m-0 text-step-2 font-semibold">
            {t('sales.customer.statement.title')}
          </h1>
          <Text weight="medium">{customer.name}</Text>
          {customer.taxId === undefined ? null : (
            <Text>
              {translateKey(
                `entity:customer.values.taxIdType.${customer.taxIdType}`,
              )}{' '}
              {customer.taxId}
            </Text>
          )}
          <Text muted data-testid="statement-print-as-of">
            {t('sales.customer.statement.asOf', {
              date: new Intl.DateTimeFormat(locale, {
                dateStyle: 'long',
              }).format(new Date()),
            })}
          </Text>
        </Stack>
        <CustomerStatementBody
          statement={statement}
          locale={locale}
          t={t}
          translateKey={translateKey}
        />
        <div className="print:hidden">
          <Button type="button" onClick={() => window.print()}>
            {t('sales.customer.statement.printAction')}
          </Button>
        </div>
      </article>
    </>
  );
}
