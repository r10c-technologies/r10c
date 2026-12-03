// sales-service loads no catalog shell, so the declaration is loaded here.
import '@r10c/business-ts-i18n/locales';

import { createHash, randomBytes } from 'node:crypto';

import { formattingLocale } from '@entifix/core';
import { r10cCatalogs } from '@r10c/business-ts-i18n';

import type { StatementMail } from '../ports/statement-mailer';
import {
  fillStatementTemplate,
  type StatementLanguage,
} from './statement-mail';

/**
 * A fresh invitation token (ADR 0093 §3): the one thing the buyer is mailed,
 * and never stored — the customer keeps its digest.
 */
export const newInviteToken = (): string =>
  randomBytes(24).toString('base64url');

/** The digest an invitation is stored and looked up by. */
export const inviteDigestOf = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** The storefront page that redeems an invitation, for one vendor. */
export const inviteUrlOf = (
  storefrontOrigin: string,
  language: StatementLanguage,
  vendorId: string,
  token: string,
): string => {
  const url = new URL(`/${language}/account/link`, storefrontOrigin);
  url.searchParams.set('v', vendorId);
  url.searchParams.set('t', token);
  return url.toString();
};

export interface InviteMailInput {
  readonly to: string;
  readonly name: string;
  readonly vendorName: string | undefined;
  readonly url: string;
  readonly expiresAt: Date;
  readonly language: StatementLanguage;
}

/** The invitation as a mail: who invites, why, the link and when it ends. */
export const composeInviteMail = (input: InviteMailInput): StatementMail => {
  const catalog = input.language === 'en' ? r10cCatalogs.en : r10cCatalogs.es;
  const copy = catalog.r10c.mail.buyerInvite;
  const vendor = input.vendorName?.trim() ?? '';
  const named = vendor !== '';
  const date = new Intl.DateTimeFormat(formattingLocale(input.language), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Guatemala',
  }).format(input.expiresAt);
  const lines = [
    fillStatementTemplate(copy.greeting, { name: input.name }),
    named ? fillStatementTemplate(copy.intro, { vendor }) : copy.introUnnamed,
    copy.benefit,
    fillStatementTemplate(copy.action, { url: input.url }),
    fillStatementTemplate(copy.expiry, { date }),
  ];
  const escape = (text: string) =>
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  return {
    to: input.to,
    subject: named
      ? fillStatementTemplate(copy.subject, { vendor })
      : copy.subjectUnnamed,
    text: lines.join('\n\n'),
    html: lines
      .map(line =>
        line.includes(input.url)
          ? `<p>${escape(line).replace(
              escape(input.url),
              `<a href="${escape(input.url)}">${escape(input.url)}</a>`,
            )}</p>`
          : `<p>${escape(line)}</p>`,
      )
      .join(''),
  };
};
