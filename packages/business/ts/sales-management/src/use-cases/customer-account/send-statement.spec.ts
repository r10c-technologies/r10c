import { EntityRepositoryFactoryTag } from '@entifix/business';
import { NotFound, Unavailable } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { CustomerEmailMissing } from '../../failures/sales-failures.js';
import { CustomerLedgerTag } from '../../ports/customer-ledger.js';
import {
  type StatementMail,
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer.js';
import { makeInMemoryCustomerLedger } from '../../testing/in-memory-customer-ledger.js';
import { receivablesDialsLayer } from '../../testing/receivables-dials.js';
import { SEND_STATEMENT, SendStatementUC } from './send-statement.js';

const world = (failMail = false) => {
  const sent: StatementMail[] = [];
  const ledger = makeInMemoryCustomerLedger();
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () =>
        Effect.succeed(
          makeInMemoryEntityRepository([
            Object.assign(new Customer('Sol'), {
              id: 'k-1',
              email: 'sol@example.com',
              status: 'retired',
            }),
            Object.assign(new Customer('Luna'), { id: 'k-2' }),
          ]),
        ),
    } as never),
    Layer.succeed(CustomerLedgerTag, ledger),
    receivablesDialsLayer(),
    Layer.succeed(VendorNamesTag, {
      nameOf: () => Effect.succeed('Ferretería Demo'),
    }),
    Layer.succeed(StatementMailerTag, {
      send: mail =>
        failMail
          ? Effect.fail(new Unavailable({ dependency: 'smtp' }))
          : Effect.sync(() => {
              sent.push(mail);
            }),
    }),
  );
  const run = (id: string, language?: 'en') =>
    SendStatementUC.run({
      organizationId: 'org-1',
      id,
      payload: language === undefined ? {} : { language },
      at: new Date('2026-11-30T12:00:00Z'),
    }).pipe(Effect.provide(layer));
  return {
    sent,
    ledger,
    ok: (id: string, language?: 'en') => Effect.runPromise(run(id, language)),
    refused: (id: string) => Effect.runPromise(Effect.flip(run(id))),
  };
};

describe('send-statement', () => {
  it('derives its permission from the verb', () => {
    expect(SEND_STATEMENT).toBe('sales-management:customer:send-statement');
  });

  it('mails a customer — even a retired one — their statement at the address on file', async () => {
    const { ok, sent, ledger } = world();
    await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 10_000, 'GTQ'));

    const customer = await ok('k-1');

    expect(customer.id).toBe('k-1');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'sol@example.com',
      subject: 'Tu estado de cuenta con Ferretería Demo',
    });
  });

  it('writes in the language asked for', async () => {
    const { ok, sent } = world();

    await ok('k-1', 'en');

    expect(sent[0]?.subject).toBe('Your statement with Ferretería Demo');
  });

  it('refuses a customer with no email, and one the vendor does not have', async () => {
    const { refused, sent } = world();

    expect(await refused('k-2')).toBeInstanceOf(CustomerEmailMissing);
    expect(await refused('k-9')).toBeInstanceOf(NotFound);
    expect(sent).toEqual([]);
  });

  it('fails as the mail server does', async () => {
    const { refused } = world(true);

    expect(await refused('k-1')).toBeInstanceOf(Unavailable);
  });
});
