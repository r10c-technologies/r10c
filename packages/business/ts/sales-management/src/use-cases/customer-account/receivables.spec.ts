import { EntityRepositoryFactoryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { CustomerLedgerTag } from '../../ports/customer-ledger.js';
import {
  type StatementMail,
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer.js';
import { makeInMemoryCustomerLedger } from '../../testing/in-memory-customer-ledger.js';
import { receivablesDialsLayer } from '../../testing/receivables-dials.js';
import { composeReminderMail } from '../../values/statement-mail.js';
import { statementOf } from './account-flows.js';
import { WAIVE_INTEREST, WaiveInterestUC } from './customer-verbs.js';
import { reviewAccount, sweepReceivables } from './receivables.js';

const ORG = 'org-1';

const customer = (
  id: string,
  members: Partial<
    Pick<
      Customer,
      'email' | 'interestRatePerMonth' | 'dunning' | 'paymentTermDays'
    >
  >,
) => Object.assign(new Customer(`Cliente ${id}`), { id, ...members });

const world = (
  customers: readonly Customer[],
  options: { vendor?: string; failMail?: boolean } = {},
) => {
  let clock = new Date('2026-09-01T12:00:00Z');
  const ledger = makeInMemoryCustomerLedger(() => clock);
  const sent: StatementMail[] = [];
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(makeInMemoryEntityRepository([...customers])),
    } as never),
    Layer.succeed(CustomerLedgerTag, ledger),
    receivablesDialsLayer(),
    Layer.succeed(VendorNamesTag, {
      nameOf: () => Effect.succeed(options.vendor),
    }),
    Layer.succeed(StatementMailerTag, {
      send: mail =>
        options.failMail === true
          ? Effect.fail(new Unavailable({ dependency: 'smtp' }))
          : Effect.sync(() => {
              sent.push(mail);
            }),
    }),
  );
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>,
    );
  const charge = async (customerId: string, amount: number, iso: string) => {
    clock = new Date(iso);
    await run(ledger.setLimit(ORG, customerId, 1_000_000, 'GTQ'));
    await run(
      ledger.charge(
        ORG,
        { customerId, orderId: `o-${iso}`, amount, currency: 'GTQ' },
        `k-${customerId}-${iso}`,
      ),
    );
  };
  return { ledger, sent, run, charge };
};

describe('the receivables pass (ADR 0091)', () => {
  it('posts each closed month’s interest once, and reminds once', async () => {
    const sol = customer('k-1', {
      email: 'sol@example.com',
      interestRatePerMonth: 200,
    });
    const { ledger, sent, run, charge } = world([sol], {
      vendor: 'Ferretería Demo',
    });
    // Due 1 October; overdue at the closes of October and November.
    await charge('k-1', 10_000, '2026-09-01T12:00:00Z');

    const first = await run(sweepReceivables(new Date('2026-12-02T12:00:00Z')));
    const again = await run(sweepReceivables(new Date('2026-12-03T12:00:00Z')));

    expect(first).toEqual({
      reviewed: 1,
      interestPosted: 2,
      reminded: 1,
      failed: [],
    });
    expect(again).toMatchObject({ interestPosted: 0, reminded: 0 });
    const movements = await run(ledger.movements(ORG, 'k-1'));
    expect(
      movements
        .filter(movement => movement.kind === 'interest')
        .map(movement => [movement.id, movement.amount]),
    ).toEqual([
      ['k-1:interest:2026-10', 200],
      // October's interest, dated 1 November, falls due by the same 30
      // days' terms: not yet overdue at November's close.
      ['k-1:interest:2026-11', 200],
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'sol@example.com',
      subject: 'Recordatorio de pago de Ferretería Demo',
    });
    expect(sent[0]?.text).toContain('interés de 2% mensual');

    // A week on, the next reminder is due.
    const week = await run(sweepReceivables(new Date('2026-12-09T12:00:00Z')));
    expect(week).toMatchObject({ reminded: 1 });
  });

  it('charges no interest at a zero rate, and chases nobody it should not', async () => {
    const { sent, run, charge, ledger } = world([
      customer('k-1', { email: 'a@example.com' }),
      customer('k-2', { email: 'b@example.com', dunning: false }),
      customer('k-3', {}),
      customer('k-4', { email: 'd@example.com', paymentTermDays: 365 }),
      // Paid on time, then bought again: no month closed on anything overdue.
      customer('k-5', { interestRatePerMonth: 300 }),
    ]);
    for (const id of ['k-1', 'k-2', 'k-3', 'k-4', 'k-5'])
      await charge(id, 1_000, '2026-09-01T12:00:00Z');
    await run(
      ledger.pay(
        ORG,
        { customerId: 'k-5', amount: 1_000, currency: 'GTQ' },
        'p-5',
      ),
    );
    await charge('k-5', 700, '2026-11-20T12:00:00Z');

    const pass = await run(sweepReceivables(new Date('2026-12-02T12:00:00Z')));

    expect(pass).toMatchObject({ reviewed: 5, interestPosted: 0, reminded: 1 });
    expect(sent.map(mail => mail.to)).toEqual(['a@example.com']);
    expect(sent[0]?.subject).toBe('Recordatorio de pago');
    expect(sent[0]?.text).not.toContain('interés');
  });

  it('skips an account whose customer is gone, and reports a failed one', async () => {
    const { run, charge, ledger } = world([], { failMail: true });
    await charge('k-gone', 1_000, '2026-09-01T12:00:00Z');
    expect(
      await run(reviewAccount(ORG, 'k-gone', new Date('2026-12-02Z'))),
    ).toEqual({ interestPosted: 0, reminded: false });
    expect(await run(reviewAccount(ORG, 'k-none', new Date()))).toEqual({
      interestPosted: 0,
      reminded: false,
    });

    const failing = world([customer('k-1', { email: 'a@example.com' })], {
      failMail: true,
    });
    await failing.charge('k-1', 1_000, '2026-09-01T12:00:00Z');
    const pass = await failing.run(
      sweepReceivables(new Date('2026-12-02T12:00:00Z')),
    );
    expect(pass.failed).toEqual([
      {
        organizationId: ORG,
        customerId: 'k-1',
        failure: expect.objectContaining({ _tag: 'Unavailable' }),
      },
    ]);
    expect(ledger).toBeDefined();
  });

  it('loses a reminder claimed by another sender', async () => {
    const { run, charge, ledger, sent } = world([
      customer('k-1', { email: 'a@example.com' }),
    ]);
    await charge('k-1', 1_000, '2026-09-01T12:00:00Z');
    const asOf = new Date('2026-12-02T12:00:00Z');
    const stale = await run(ledger.account(ORG, 'k-1'));
    // Another replica claims between this one's read and its claim.
    await run(ledger.claimReminder(ORG, 'k-1', stale?.remindedAt, asOf));
    const raced = {
      ...ledger,
      account: () => Effect.succeed(stale),
    };

    const review = await Effect.runPromise(
      reviewAccount(ORG, 'k-1', asOf).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(EntityRepositoryFactoryTag, {
              for: () =>
                Effect.succeed(
                  makeInMemoryEntityRepository([
                    customer('k-1', { email: 'a@example.com' }),
                  ]),
                ),
            } as never),
            Layer.succeed(CustomerLedgerTag, raced),
            receivablesDialsLayer(),
            Layer.succeed(VendorNamesTag, {
              nameOf: () => Effect.succeed(undefined),
            }),
            Layer.succeed(StatementMailerTag, { send: () => Effect.void }),
          ),
        ),
      ),
    );

    expect(review).toEqual({ interestPosted: 0, reminded: false });
    expect(sent).toEqual([]);
  });
});

describe('a month another replica posted first', () => {
  it('counts nothing for an interest the ledger answers as a replay', async () => {
    const sol = customer('k-1', {
      email: 'sol@example.com',
      interestRatePerMonth: 200,
    });
    const { ledger, run, charge } = world([sol]);
    await charge('k-1', 10_000, '2026-09-01T12:00:00Z');
    const asOf = new Date('2026-12-02T12:00:00Z');
    await run(reviewAccount(ORG, 'k-1', asOf));
    // Read before the other replica's posts landed: no interest in sight.
    const before = (await run(ledger.movements(ORG, 'k-1'))).filter(
      movement => movement.kind !== 'interest',
    );
    const raced = { ...ledger, movements: () => Effect.succeed(before) };

    const review = await Effect.runPromise(
      reviewAccount(ORG, 'k-1', asOf).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(EntityRepositoryFactoryTag, {
              for: () => Effect.succeed(makeInMemoryEntityRepository([sol])),
            } as never),
            Layer.succeed(CustomerLedgerTag, raced),
            receivablesDialsLayer(),
            Layer.succeed(VendorNamesTag, {
              nameOf: () => Effect.succeed(undefined),
            }),
            Layer.succeed(StatementMailerTag, { send: () => Effect.void }),
          ),
        ),
      ),
    );

    expect(review.interestPosted).toBe(0);
  });
});

describe('waive-interest (ADR 0091 §4)', () => {
  it('forgives interest on the request’s key, and derives its permission', async () => {
    const { run, charge, ledger } = world([
      customer('k-1', { interestRatePerMonth: 100 }),
    ]);
    await charge('k-1', 10_000, '2026-09-01T12:00:00Z');
    await run(sweepReceivables(new Date('2026-11-02T12:00:00Z')));

    const waived = await run(
      WaiveInterestUC.run({
        organizationId: ORG,
        id: 'k-1',
        payload: { amount: 100, currency: 'GTQ', reference: '  goodwill ' },
        idempotencyKey: 'w-1',
      }),
    );
    const plain = await run(
      Effect.flip(
        WaiveInterestUC.run({
          organizationId: ORG,
          id: 'k-1',
          payload: { amount: 1, currency: 'GTQ', reference: '  ' },
          idempotencyKey: 'w-2',
        }),
      ),
    );

    expect(waived).toMatchObject({
      kind: 'interest-waiver',
      amount: -100,
      reference: 'goodwill',
    });
    expect(plain).toMatchObject({ code: 'interestWaiverExceedsInterest' });
    const unreferenced = await run(
      Effect.flip(
        WaiveInterestUC.run({
          organizationId: ORG,
          id: 'k-1',
          payload: { amount: 1, currency: 'GTQ' },
          idempotencyKey: 'w-3',
        }),
      ),
    );
    expect(unreferenced).toMatchObject({
      code: 'interestWaiverExceedsInterest',
    });
    expect((await run(ledger.account(ORG, 'k-1')))?.interestOpen).toBe(0);
    expect(WAIVE_INTEREST).toBe('sales-management:customer:waive-interest');
  });
});

describe('what is overdue, on the statement and in a reminder', () => {
  it('measures the statement’s overdue by the customer’s terms', async () => {
    const { run, charge } = world([customer('k-1', { paymentTermDays: 10 })]);
    await charge('k-1', 2_500, '2026-11-20T12:00:00Z');

    const read = await run(
      statementOf(ORG, 'k-1', new Date('2026-12-02T12:00:00Z')),
    );

    expect(read).toMatchObject({ overdue: 2_500, termDays: 10 });
  });

  it('writes a reminder in English, and none without an email', () => {
    const english = composeReminderMail({
      customer: customer('k-1', {
        email: 'a@example.com',
        interestRatePerMonth: 150,
      }),
      balance: 12_000,
      currency: 'GTQ',
      overdue: 10_000,
      asOf: new Date('2026-12-02T12:00:00Z'),
      vendorName: 'Demo Hardware',
      language: 'en',
    });
    expect(english?.subject).toBe('Payment reminder from Demo Hardware');
    expect(english?.text).toContain('1.5%');
    expect(english?.html).toContain('<p>');
    expect(
      composeReminderMail({
        customer: customer('k-1', {}),
        balance: 1,
        currency: 'GTQ',
        overdue: 1,
        asOf: new Date(),
        vendorName: undefined,
        language: 'es',
      }),
    ).toBeUndefined();
  });
});
