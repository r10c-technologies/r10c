import { Unavailable } from '@entifix/core';
import {
  type StatementMail,
  type StatementMailer,
  StatementMailerTag,
} from '@r10c/business-ts-sales-management';
import { Effect, Layer } from 'effect';
import { createTransport } from 'nodemailer';

/** The one call this cell makes on its driver: hand a message to the server. */
export interface MailTransport {
  readonly sendMail: (message: {
    readonly from: string;
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly html: string;
  }) => Promise<unknown>;
}

/**
 * Where the mail server listens, who a statement is from, and — for a
 * provider rather than the lab's Mailpit — the account it is sent as and
 * whether the hop must be encrypted. The same rows order-service reads for a
 * buyer's receipt (#692), on sales-service's own configuration.
 */
export interface SmtpOptions {
  readonly host: string;
  readonly port: number;
  readonly from: string;
  /** Empty or absent: no authentication, as Mailpit takes none. */
  readonly user?: string;
  readonly password?: string;
  /** Upgrade to TLS with `STARTTLS` and refuse to send without it. */
  readonly tls?: boolean;
}

/**
 * A {@link StatementMailer} over a mail transport: one `sendMail` per
 * statement, and any failure of it answered `Unavailable` — the vendor is
 * told and asks again, so a mail server that did not answer is never a defect.
 */
export const smtpStatementMailer = (
  transport: MailTransport,
  from: string,
): StatementMailer => ({
  send: (mail: StatementMail) =>
    Effect.tryPromise({
      try: () => transport.sendMail({ from, ...mail }),
      catch: () => new Unavailable({ dependency: 'smtp' }),
    }).pipe(Effect.asVoid),
});

/**
 * The transport's options. In the lab, Mailpit on `:30825`, which accepts
 * anything: no TLS, no authentication. A provider is the same rows with a
 * user, a password and `tls`: the connection starts plain and `STARTTLS`
 * upgrades it — `requireTLS` refuses to send a password, or a customer's
 * account, over a hop that did not upgrade.
 *
 * ⚠️ A copy of order-management's cell's, and it has to be: a cell may not
 * import another cell (ADR 0060), and a transport's options are this
 * driver's, which no business package may name.
 */
export const transportOptionsOf = ({
  host,
  port,
  user,
  password,
  tls,
}: Omit<SmtpOptions, 'from'>) => ({
  host,
  port,
  secure: false,
  requireTLS: tls === true,
  ...(user === undefined || user === ''
    ? {}
    : { auth: { user, pass: password ?? '' } }),
});

/** A nodemailer transport over {@link transportOptionsOf}. */
export const makeSmtpTransport = (
  options: Omit<SmtpOptions, 'from'>,
): MailTransport => createTransport(transportOptionsOf(options));

/** The statement mailer sales-service composes, built once at boot. */
export const smtpStatementMailerLayer = (options: SmtpOptions) =>
  Layer.effect(
    StatementMailerTag,
    Effect.sync(() =>
      smtpStatementMailer(makeSmtpTransport(options), options.from),
    ),
  );
