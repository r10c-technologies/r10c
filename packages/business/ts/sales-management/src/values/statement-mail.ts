// sales-service loads no catalog shell, so the declaration is loaded here:
// without it `es` would be written as Spain writes it.
import '@r10c/business-ts-i18n/locales';

import { formattingLocale } from '@entifix/core';
import { r10cCatalogs } from '@r10c/business-ts-i18n';

import type { AccountMovement } from '../entities/account-movement';
import type { Customer } from '../entities/customer';
import type { CustomerAccount } from '../entities/customer-account';
import type { StatementMail } from '../ports/statement-mailer';
import { type Aging, AgingBuckets } from './aging';

/** The languages a statement is written in; Spanish, the default, for any other. */
export type StatementLanguage = 'es' | 'en';

/** `{{name}}` placeholders, filled from `values`; an unknown one stays put. */
export const fillStatementTemplate = (
  template: string,
  values: Readonly<Record<string, string>>,
): string =>
  template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) =>
    key in values ? (values[key] as string) : whole,
  );

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** An amount in minor units, as the locale writes that currency. */
const money = (locale: string, amount: number, currency: string): string => {
  const format = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  });
  // Always set for a currency format: GTQ answers 2, a zero-decimal one 0.
  const digits = format.resolvedOptions().maximumFractionDigits as number;
  return format.format(amount / 10 ** digits);
};

/** A day as the locale writes it, in Guatemala's time zone. */
const day = (locale: string, at: Date): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'America/Guatemala',
  }).format(at);

/** What a statement mail says: the account, its aging and every line. */
export interface StatementMailInput {
  readonly customer: Customer;
  readonly account: CustomerAccount | undefined;
  readonly movements: readonly AccountMovement[];
  readonly aging: Aging;
  /** What is past its due date (ADR 0091 §2); shown only when positive. */
  readonly overdue: number;
  readonly asOf: Date;
  /** The name the vendor sells under, when it could be read. */
  readonly vendorName: string | undefined;
  readonly language: StatementLanguage;
}

/**
 * A customer's statement as a mail (ADR 0088 §9): who it is from, the balance,
 * the limit and what is still available, how old the debt is, and every line
 * that moved it — the statement the record page shows, in the customer's
 * inbox. `undefined` for a customer with no email to write to.
 */
export const composeStatementMail = (
  input: StatementMailInput,
): StatementMail | undefined => {
  const { customer, account } = input;
  const to = customer.email?.trim();
  if (to === undefined || to === '') return undefined;
  const catalog = input.language === 'en' ? r10cCatalogs.en : r10cCatalogs.es;
  const copy = catalog.r10c.mail.statement;
  const buckets = catalog.r10c.sales.customer.statement.buckets;
  const kinds = catalog.entity['account-movement'].values.kind;
  const locale = formattingLocale(input.language);
  const vendor = input.vendorName?.trim() ?? '';
  const named = vendor !== '';
  const date = day(locale, input.asOf);

  const paragraphs: (readonly string[])[] = [
    [fillStatementTemplate(copy.greeting, { name: customer.name })],
    [
      named
        ? fillStatementTemplate(copy.intro, { vendor, date })
        : fillStatementTemplate(copy.introUnnamed, { date }),
    ],
  ];
  if (account === undefined) {
    paragraphs.push([copy.closed]);
  } else {
    const { currency } = account;
    paragraphs.push([
      // Below zero, the vendor holds the customer's money (ADR 0089 §6).
      account.balance < 0
        ? fillStatementTemplate(copy.credit, {
            amount: money(locale, -account.balance, currency),
          })
        : fillStatementTemplate(copy.balance, {
            amount: money(locale, account.balance, currency),
          }),
      fillStatementTemplate(copy.creditLimit, {
        amount: money(locale, account.creditLimit, currency),
      }),
      fillStatementTemplate(copy.available, {
        amount: money(locale, account.available, currency),
      }),
      ...(input.overdue > 0
        ? [
            fillStatementTemplate(copy.overdue, {
              amount: money(locale, input.overdue, currency),
            }),
          ]
        : []),
    ]);
    paragraphs.push([
      copy.agingHeading,
      ...AgingBuckets.map(bucket =>
        fillStatementTemplate(copy.aging, {
          bucket: buckets[bucket],
          amount: money(locale, input.aging[bucket], currency),
        }),
      ),
    ]);
    paragraphs.push([
      copy.movementsHeading,
      ...(input.movements.length === 0
        ? [copy.empty]
        : input.movements.map(movement =>
            fillStatementTemplate(copy.movement, {
              date: day(locale, movement.recordedAt),
              kind: kinds[movement.kind],
              order:
                movement.orderNumber === undefined
                  ? ''
                  : fillStatementTemplate(copy.order, {
                      number: movement.orderNumber,
                    }),
              amount: money(locale, movement.amount, movement.currency),
            }),
          )),
    ]);
  }
  paragraphs.push([copy.closing]);

  return {
    to,
    subject: named
      ? fillStatementTemplate(copy.subject, { vendor })
      : copy.subjectUnnamed,
    text: paragraphs.map(lines => lines.join('\n')).join('\n\n'),
    html: paragraphs
      .map(lines => `<p>${lines.map(escapeHtml).join('<br>')}</p>`)
      .join('\n'),
  };
};

/** What a reminder says: who owes, how much is overdue, and what it costs. */
export interface ReminderMailInput {
  readonly customer: Customer;
  /** The balance after this pass's interest, in `currency`. */
  readonly balance: number;
  readonly currency: string;
  readonly overdue: number;
  readonly asOf: Date;
  readonly vendorName: string | undefined;
  readonly language: StatementLanguage;
}

/**
 * A reminder that part of an account is overdue (ADR 0091 §5): the overdue
 * amount, the balance, and the interest rate when there is one. `undefined`
 * for a customer with no email.
 */
export const composeReminderMail = (
  input: ReminderMailInput,
): StatementMail | undefined => {
  const { customer, currency } = input;
  const to = customer.email?.trim();
  if (to === undefined || to === '') return undefined;
  const catalog = input.language === 'en' ? r10cCatalogs.en : r10cCatalogs.es;
  const copy = catalog.r10c.mail.reminder;
  const locale = formattingLocale(input.language);
  const vendor = input.vendorName?.trim() ?? '';
  const named = vendor !== '';
  const date = day(locale, input.asOf);
  const overdue = money(locale, input.overdue, currency);
  const rate = customer.interestRatePerMonth ?? 0;

  const paragraphs: (readonly string[])[] = [
    [fillStatementTemplate(copy.greeting, { name: customer.name })],
    [
      named
        ? fillStatementTemplate(copy.intro, { vendor, date, amount: overdue })
        : fillStatementTemplate(copy.introUnnamed, { date, amount: overdue }),
      fillStatementTemplate(copy.balance, {
        amount: money(locale, input.balance, currency),
      }),
      ...(rate > 0
        ? [
            fillStatementTemplate(copy.interest, {
              rate: new Intl.NumberFormat(locale, {
                style: 'percent',
                maximumFractionDigits: 2,
              }).format(rate / 10_000),
            }),
          ]
        : []),
    ],
    [copy.closing],
  ];
  return {
    to,
    subject: named
      ? fillStatementTemplate(copy.subject, { vendor })
      : copy.subjectUnnamed,
    text: paragraphs.map(lines => lines.join('\n')).join('\n\n'),
    html: paragraphs
      .map(lines => `<p>${lines.map(escapeHtml).join('<br>')}</p>`)
      .join('\n'),
  };
};
