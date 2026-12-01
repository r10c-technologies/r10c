import {
  type StatementMail,
  StatementMailerTag,
} from '@r10c/business-ts-sales-management';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import {
  makeSmtpTransport,
  smtpStatementMailer,
  smtpStatementMailerLayer,
  transportOptionsOf,
} from './smtp-statement-mailer.js';

const MAIL: StatementMail = {
  to: 'ana@correo.com',
  subject: 'Tu estado de cuenta',
  text: 'texto',
  html: '<p>texto</p>',
};

describe('smtpStatementMailer', () => {
  it('hands the message to the transport, from the configured sender', async () => {
    const sendMail = vi.fn(() => Promise.resolve({ messageId: 'm-1' }));

    await Effect.runPromise(
      smtpStatementMailer({ sendMail }, 'cuentas@r10c.test').send(MAIL),
    );

    expect(sendMail).toHaveBeenCalledWith({
      from: 'cuentas@r10c.test',
      ...MAIL,
    });
  });

  it('answers a transport that failed as unavailable, never a defect', async () => {
    const sendMail = () => Promise.reject(new Error('ECONNREFUSED'));

    const failure = await Effect.runPromise(
      Effect.flip(smtpStatementMailer({ sendMail }, 'x@r10c.test').send(MAIL)),
    );

    expect(failure).toMatchObject({ _tag: 'Unavailable', dependency: 'smtp' });
  });
});

describe('the smtp layer', () => {
  it('builds a transport for the server without dialling it', () => {
    const transport = makeSmtpTransport({ host: '127.0.0.1', port: 30825 });

    expect(typeof transport.sendMail).toBe('function');
  });

  it('authenticates and requires STARTTLS only when the rows ask for it', () => {
    expect(transportOptionsOf({ host: 'h', port: 30825 })).toEqual({
      host: 'h',
      port: 30825,
      secure: false,
      requireTLS: false,
    });
    expect(
      transportOptionsOf({ host: 'h', port: 587, user: '', tls: false }),
    ).not.toHaveProperty('auth');
    expect(
      transportOptionsOf({
        host: 'smtp.example.test',
        port: 587,
        user: 'u',
        password: 'p',
        tls: true,
      }),
    ).toEqual({
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: 'u', pass: 'p' },
    });
    expect(transportOptionsOf({ host: 'h', port: 1, user: 'u' })).toMatchObject(
      { auth: { user: 'u', pass: '' } },
    );
  });

  it('provides the mailer from the configured server', async () => {
    const mailer = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          return yield* StatementMailerTag;
        }),
        smtpStatementMailerLayer({
          host: '127.0.0.1',
          port: 30825,
          from: 'x@r10c.test',
        }),
      ),
    );

    expect(typeof mailer.send).toBe('function');
  });
});
