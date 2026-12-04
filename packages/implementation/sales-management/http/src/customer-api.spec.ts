import {
  type EntityApiContext,
  EntityRepositoryFactoryTag,
  OrganizationIdTag,
} from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { PublishedPriceReaderTag } from '@r10c/business-ts-catalog-contracts';
import {
  Customer,
  CustomerLedgerTag,
  type StatementMail,
  StatementMailerTag,
  VendorNamesTag,
} from '@r10c/business-ts-sales-management';
import {
  makeInMemoryCustomerLedger,
  receivablesDialsLayer,
} from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  accountMovementApi,
  customerAccountApi,
  customerAccountEndpoints,
  customerApi,
} from './sales-api.js';

const context: EntityApiContext = {
  organizationId: 'org-1',
  links: { record: () => [], collection: () => [] },
};

/** What the statement mailer was handed, across a spec. */
const mailed: StatementMail[] = [];

const world = () => {
  const ledger = makeInMemoryCustomerLedger();
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () =>
        Effect.succeed(
          makeInMemoryEntityRepository([
            Object.assign(new Customer('Sol'), {
              id: 'k-1',
              status: 'active',
              revision: 1,
              email: 'sol@example.com',
            }),
          ]),
        ),
    }),
    Layer.succeed(PublishedPriceReaderTag, {
      bySku: () => Effect.succeed(undefined),
      priceOf: offeringId =>
        Effect.succeed({
          offeringId,
          name: 'Clavo',
          specificationId: 'spec-1',
          specificationVersion: 1,
          vendorId: 'org-1',
          amount: 25,
          currency: 'GTQ',
          saleUnit: 'UN',
          quantityStep: 1,
          quantityMinimum: 1,
          pricePer: 1,
        }),
    }),
    Layer.succeed(CustomerLedgerTag, ledger),
    receivablesDialsLayer(),
    Layer.succeed(OrganizationIdTag, 'org-1'),
    Layer.succeed(VendorNamesTag, {
      nameOf: () => Effect.succeed(undefined),
    }),
    Layer.succeed(StatementMailerTag, {
      send: mail =>
        Effect.sync(() => {
          mailed.push(mail);
        }),
    }),
  );
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E>,
    );
};

const [
  setPrices,
  setCreditLimit,
  recordPayment,
  refundCredit,
  waiveInterest,
  ,
  ,
  // The buyer-link verbs are specified in buyer-link-api.spec.ts.
  sendStatement,
] = customerApi.options.useCases;
const [statement, charge, credit, reverse] = customerAccountEndpoints;

describe('the customer declarations', () => {
  it('scope every read to the caller’s organization and never delete a customer', () => {
    expect(customerApi.options.verbs).toEqual([
      'list',
      'get',
      'create',
      'update',
    ]);
    expect(customerAccountApi.options.verbs).toEqual(['list', 'get']);
    expect(accountMovementApi.options.verbs).toEqual(['list', 'get']);
    expect(recordPayment.idempotent).toBe('unit');
    expect(refundCredit.idempotent).toBe('unit');
    expect(waiveInterest.idempotent).toBe('unit');
  });

  it('waives interest the receivables pass charged, and states what is overdue', async () => {
    const run = world();
    await run(
      setCreditLimit.handler(
        {
          params: { id: 'k-1' },
          payload: { creditLimit: 1_000, currency: 'GTQ' },
        },
        context,
      ),
    );
    await run(
      Effect.flatMap(CustomerLedgerTag, ledger =>
        ledger.postInterest('org-1', {
          customerId: 'k-1',
          period: '2026-10',
          amount: 40,
          currency: 'GTQ',
          at: new Date('2026-11-01T00:00:00Z'),
        }),
      ),
    );

    const waived = await run(
      waiveInterest.handler(
        { params: { id: 'k-1' }, payload: { amount: 15, currency: 'GTQ' } },
        context,
      ),
    );
    const read = await run(
      statement.handler({ params: { id: 'k-1' } } as never),
    );

    expect(waived).toMatchObject({
      data: { kind: 'interest-waiver', amount: -15 },
    });
    expect(read).toMatchObject({
      balance: 25,
      interestOpen: 25,
      termDays: 30,
      overdue: 25,
    });
  });

  it('credits a return as the flow does, and pays the credit back at the till', async () => {
    const run = world();
    const credited = await run(
      credit.handler({
        payload: {
          customerId: 'k-1',
          orderId: 'o-1',
          orderNumber: 'R-1',
          returnId: 'ret-1',
          amount: 300,
          currency: 'GTQ',
        },
      } as never),
    );
    await run(
      credit.handler({
        payload: {
          customerId: 'k-1',
          orderId: 'o-2',
          returnId: 'ret-2',
          amount: 50,
          currency: 'GTQ',
        },
      } as never),
    );
    const refunded = await run(
      refundCredit.handler(
        {
          params: { id: 'k-1' },
          payload: { amount: 100, currency: 'GTQ' },
        },
        context,
      ),
    );

    expect(credited).toEqual({ id: expect.any(String) });
    expect(refunded).toMatchObject({
      data: { kind: 'credit-refund', amount: 100 },
    });
    const read = await run(
      statement.handler({ params: { id: 'k-1' } } as never),
    );
    expect(read).toMatchObject({ balance: -250 });
    expect(read.movements[0]).toMatchObject({
      kind: 'return-credit',
      orderNumber: 'R-1',
      reference: 'ret-1',
    });
  });

  it('opens an account, charges it as the flow does, takes a payment, and states the result', async () => {
    const run = world();

    expect(
      await run(
        setPrices.handler(
          {
            params: { id: 'k-1' },
            payload: { prices: [{ offeringId: 'o-1', amount: 20 }] },
          },
          context,
        ),
      ),
    ).toMatchObject({ data: { prices: [{ offeringId: 'o-1', amount: 20 }] } });
    expect(
      await run(
        setCreditLimit.handler(
          {
            params: { id: 'k-1' },
            payload: { creditLimit: 1_000, currency: 'GTQ' },
          },
          context,
        ),
      ),
    ).toMatchObject({ data: { creditLimit: 1_000 } });

    const charged = await run(
      charge.handler({
        payload: {
          customerId: 'k-1',
          orderId: 'o-1',
          orderNumber: 'R-1',
          amount: 600,
          currency: 'GTQ',
        },
      } as never),
    );
    await run(
      charge.handler({
        payload: {
          customerId: 'k-1',
          orderId: 'o-2',
          amount: 100,
          currency: 'GTQ',
        },
      } as never),
    );
    await run(
      recordPayment.handler(
        {
          params: { id: 'k-1' },
          payload: { amount: 200, currency: 'GTQ', reference: 'REC-1' },
        },
        context,
      ),
    );

    const read = await run(
      statement.handler({ params: { id: 'k-1' } } as never),
    );
    expect(read).toMatchObject({
      balance: 500,
      creditLimit: 1_000,
      available: 500,
      currency: 'GTQ',
      aging: { current: 500 },
    });
    expect(read.movements).toHaveLength(3);
    expect(read.movements[0]).toMatchObject({
      kind: 'charge',
      amount: 600,
      orderNumber: 'R-1',
    });
    expect(read.movements[2]).toMatchObject({
      kind: 'payment',
      amount: -200,
      reference: 'REC-1',
    });

    expect(
      await run(
        reverse.handler({
          params: { id: (charged as { id: string }).id },
        } as never),
      ),
    ).toMatchObject({ outcome: 'reversed' });
  });

  it('saves a customer with the prices they already had, and a checked NIT', async () => {
    const run = world();
    const prepare = customerApi.options.prepare as (
      customer: Customer,
      context: EntityApiContext,
    ) => Effect.Effect<Customer, unknown, never>;

    const saved = await run(
      prepare(
        Object.assign(new Customer('Sol'), {
          id: 'k-1',
          taxIdType: 'nit' as const,
          taxId: '1234567-9',
          prices: [{ offeringId: 'x', amount: 1 }],
        }),
        context,
      ),
    );

    expect(saved.taxId).toBe('12345679');
    expect(saved.prices).toBeUndefined();
  });

  it('mails a statement to the address on file, once per key', async () => {
    const run = world();
    mailed.length = 0;

    expect(sendStatement?.idempotent).toBe('edge');
    expect(
      await run(sendStatement.handler({ params: { id: 'k-1' } }, context)),
    ).toMatchObject({ data: { id: 'k-1' } });
    await run(
      sendStatement.handler(
        { params: { id: 'k-1' }, payload: { language: 'en' } },
        context,
      ),
    );

    expect(mailed.map(mail => [mail.to, mail.subject])).toEqual([
      ['sol@example.com', 'Tu estado de cuenta'],
      ['sol@example.com', 'Your statement'],
    ]);
  });

  it('states an account never opened as all zero', async () => {
    const run = world();

    expect(
      await run(statement.handler({ params: { id: 'k-1' } } as never)),
    ).toMatchObject({ balance: 0, creditLimit: 0, available: 0, currency: '' });
  });
});
