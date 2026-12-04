import { EntityRepositoryFactoryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  type PublishedPrice,
  PublishedPriceReaderTag,
} from '@r10c/business-ts-catalog-contracts';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { CustomerLedgerTag } from '../../ports/customer-ledger.js';
import { makeInMemoryCustomerLedger } from '../../testing/in-memory-customer-ledger.js';
import { receivablesDialsLayer } from '../../testing/receivables-dials.js';
import {
  chargeAccount,
  creditAccountForReturn,
  reverseAccountCharge,
  statementOf,
} from './account-flows.js';
import {
  RECORD_ACCOUNT_PAYMENT,
  RecordAccountPaymentUC,
  REFUND_CREDIT,
  RefundCreditUC,
  SET_CREDIT_LIMIT,
  SET_CUSTOMER_PRICES,
  SetCreditLimitUC,
  SetCustomerPricesUC,
} from './customer-verbs.js';

const published = (offeringId: string, vendorId: string): PublishedPrice => ({
  offeringId,
  name: offeringId,
  vendorId,
  amount: 500,
  currency: 'GTQ',
  specificationId: 'spec',
  specificationVersion: 1,
  saleUnit: 'UN',
  quantityStep: 1,
  quantityMinimum: 1,
  pricePer: 1,
});

const PRICES: Record<string, PublishedPrice> = {
  mine: published('mine', 'org-1'),
  also: published('also', 'org-1'),
  theirs: published('theirs', 'org-2'),
};

const world = () => {
  const customers = makeInMemoryEntityRepository([
    Object.assign(new Customer('Sol'), {
      id: 'k-1',
      status: 'active',
      revision: 1,
    }),
    Object.assign(new Customer('Luna'), { id: 'k-gone', status: 'retired' }),
  ]);
  const ledger = makeInMemoryCustomerLedger();
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () => Effect.succeed(customers),
    } as never),
    Layer.succeed(PublishedPriceReaderTag, {
      bySku: () => Effect.succeed(undefined),
      priceOf: offeringId => Effect.succeed(PRICES[offeringId]),
    }),
    Layer.succeed(CustomerLedgerTag, ledger),
    receivablesDialsLayer(),
  );
  const run = <A, E>(effect: Effect.Effect<A, E, never>) =>
    Effect.runPromise(effect);
  const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>;
  return {
    ok: <A, E, R>(effect: Effect.Effect<A, E, R>) => run(provided(effect)),
    refused: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      run(Effect.flip(provided(effect))),
  };
};

const prices = (rows: { offeringId: string; amount: number }[]) => ({
  organizationId: 'org-1',
  id: 'k-1',
  payload: { prices: rows },
});

describe('set-prices', () => {
  it('stores a price per offering the vendor publishes, and clears them all', async () => {
    const { ok } = world();

    const set = await ok(
      SetCustomerPricesUC.run(prices([{ offeringId: 'mine', amount: 300 }])),
    );
    expect(set.prices?.map(row => [row.offeringId, row.amount])).toEqual([
      ['mine', 300],
    ]);

    const cleared = await ok(
      SetCustomerPricesUC.run({
        ...prices([]),
        payload: { prices: [], revision: 2 },
      }),
    );
    expect(cleared.prices).toBeUndefined();
  });

  it('refuses a duplicate, an unpublished offering, another vendor’s, and a list too long', async () => {
    const { refused } = world();

    expect(
      await refused(
        SetCustomerPricesUC.run(
          prices([
            { offeringId: 'mine', amount: 1 },
            { offeringId: 'mine', amount: 2 },
          ]),
        ),
      ),
    ).toMatchObject({ problem: 'duplicate', offeringId: 'mine' });
    expect(
      await refused(
        SetCustomerPricesUC.run(prices([{ offeringId: 'nope', amount: 1 }])),
      ),
    ).toMatchObject({ problem: 'unpublished' });
    expect(
      await refused(
        SetCustomerPricesUC.run(prices([{ offeringId: 'theirs', amount: 1 }])),
      ),
    ).toMatchObject({ problem: 'notYours' });
    expect(
      await refused(
        SetCustomerPricesUC.run(
          prices(
            Array.from({ length: 201 }, (_, i) => ({
              offeringId: `o-${String(i)}`,
              amount: 1,
            })),
          ),
        ),
      ),
    ).toMatchObject({ code: 'customerPricesInvalid', problem: 'tooMany' });
  });
});

describe('the account', () => {
  it('opens at a limit, charges within it, takes a payment and ages what is left', async () => {
    const { ok, refused } = world();
    const scope = { organizationId: 'org-1', id: 'k-1' };

    expect(
      await ok(
        SetCreditLimitUC.run({
          ...scope,
          payload: { creditLimit: 1_000, currency: 'GTQ' },
        }),
      ),
    ).toMatchObject({ creditLimit: 1_000, balance: 0 });

    const charge = await ok(
      chargeAccount(
        'org-1',
        { customerId: 'k-1', orderId: 'o-1', amount: 800, currency: 'GTQ' },
        'k-a',
      ),
    );
    expect(charge).toMatchObject({ kind: 'charge', amount: 800 });
    expect(
      await refused(
        chargeAccount(
          'org-1',
          { customerId: 'k-1', orderId: 'o-2', amount: 300, currency: 'GTQ' },
          'k-b',
        ),
      ),
    ).toMatchObject({ code: 'creditLimitExceeded', available: 200 });

    const payment = await ok(
      RecordAccountPaymentUC.run({
        ...scope,
        payload: { amount: 300, currency: 'GTQ', reference: ' REC-1 ' },
        idempotencyKey: 'p-1',
      }),
    );
    expect(payment).toMatchObject({
      kind: 'payment',
      amount: -300,
      reference: 'REC-1',
    });
    const bare = await ok(
      RecordAccountPaymentUC.run({
        ...scope,
        payload: { amount: 100, currency: 'GTQ', reference: '  ' },
        idempotencyKey: undefined,
      }),
    );
    expect(bare.reference).toBeUndefined();

    const statement = await ok(statementOf('org-1', 'k-1', new Date()));
    expect(statement.account).toMatchObject({ balance: 400 });
    expect(statement.movements).toHaveLength(3);
    expect(statement.aging.current).toBe(400);
  });

  it('reverses a compensated charge, and only that one', async () => {
    const { ok } = world();
    await ok(
      SetCreditLimitUC.run({
        organizationId: 'org-1',
        id: 'k-1',
        payload: { creditLimit: 1_000, currency: 'GTQ' },
      }),
    );
    const first = await ok(
      chargeAccount(
        'org-1',
        { customerId: 'k-1', orderId: 'o-1', amount: 500, currency: 'GTQ' },
        'c-1',
      ),
    );
    await ok(
      chargeAccount(
        'org-1',
        { customerId: 'k-1', orderId: 'o-2', amount: 200, currency: 'GTQ' },
        'c-2',
      ),
    );

    expect(await ok(reverseAccountCharge('org-1', String(first.id)))).toBe(
      'reversed',
    );
    expect(
      (await ok(statementOf('org-1', 'k-1', new Date()))).account,
    ).toMatchObject({ balance: 200 });
  });

  it('refuses a charge to a stranger or a retired customer, and a statement for a stranger', async () => {
    const { refused } = world();
    const charge = (customerId: string) =>
      chargeAccount(
        'org-1',
        { customerId, orderId: 'o', amount: 1, currency: 'GTQ' },
        undefined,
      );

    expect(await refused(charge('k-x'))).toMatchObject({ _tag: 'NotFound' });
    expect(
      await refused(
        SetCreditLimitUC.run({
          organizationId: 'org-1',
          id: 'k-gone',
          payload: { creditLimit: 1, currency: 'GTQ' },
        }),
      ),
    ).toMatchObject({ code: 'customerRetired' });
    expect(await refused(charge('k-gone'))).toMatchObject({
      code: 'customerRetired',
    });
    expect(
      await refused(statementOf('org-1', 'k-x', new Date())),
    ).toMatchObject({
      _tag: 'NotFound',
    });
  });

  it('reports a store that fails while reading the customer, rather than a stranger', async () => {
    const failing = Layer.mergeAll(
      Layer.succeed(EntityRepositoryFactoryTag, {
        for: () =>
          Effect.succeed({
            ...makeInMemoryEntityRepository([]),
            get: () => Effect.fail(new Unavailable({ dependency: 'mongo' })),
          }),
      } as never),
      Layer.succeed(CustomerLedgerTag, makeInMemoryCustomerLedger()),
      receivablesDialsLayer(),
    );

    expect(
      await Effect.runPromise(
        Effect.flip(statementOf('org-1', 'k-1', new Date())).pipe(
          Effect.provide(failing),
        ),
      ),
    ).toMatchObject({ _tag: 'Unavailable' });
  });

  it('credits a return, holds what is past the debt, and pays it back in cash', async () => {
    const { ok, refused } = world();
    const scope = { organizationId: 'org-1', id: 'k-1' };
    await ok(
      SetCreditLimitUC.run({
        ...scope,
        payload: { creditLimit: 1_000, currency: 'GTQ' },
      }),
    );
    await ok(
      chargeAccount(
        'org-1',
        { customerId: 'k-1', orderId: 'o-1', amount: 400, currency: 'GTQ' },
        'c-1',
      ),
    );

    const credit = await ok(
      creditAccountForReturn(
        'org-1',
        {
          customerId: 'k-1',
          orderId: 'o-1',
          returnId: 'ret-1',
          amount: 400,
          currency: 'GTQ',
        },
        'r-1',
      ),
    );
    await ok(
      RecordAccountPaymentUC.run({
        ...scope,
        payload: { amount: 250, currency: 'GTQ' },
        idempotencyKey: 'p-1',
      }),
    );
    expect(credit).toMatchObject({ kind: 'return-credit', amount: -400 });
    expect(
      await refused(
        RefundCreditUC.run({
          ...scope,
          payload: { amount: 251, currency: 'GTQ' },
          idempotencyKey: 'x-1',
        }),
      ),
    ).toMatchObject({ code: 'creditRefundExceedsCredit', credit: 250 });
    const refund = await ok(
      RefundCreditUC.run({
        ...scope,
        payload: { amount: 200, currency: 'GTQ', reference: ' CAJA ' },
        idempotencyKey: 'x-2',
      }),
    );
    const bare = await ok(
      RefundCreditUC.run({
        ...scope,
        payload: { amount: 50, currency: 'GTQ', reference: ' ' },
        idempotencyKey: undefined,
      }),
    );
    expect(refund).toMatchObject({
      kind: 'credit-refund',
      amount: 200,
      reference: 'CAJA',
    });
    expect(bare.reference).toBeUndefined();
    const statement = await ok(statementOf('org-1', 'k-1', new Date()));
    expect(statement.account).toMatchObject({ balance: 0 });
    expect(statement.aging).toEqual({
      current: 0,
      days31to60: 0,
      days61to90: 0,
      over90: 0,
    });
  });

  it('credits a retired customer’s return, and never a stranger’s', async () => {
    const { ok, refused } = world();
    const credit = (customerId: string) =>
      creditAccountForReturn(
        'org-1',
        {
          customerId,
          orderId: 'o',
          returnId: `ret-${customerId}`,
          amount: 10,
          currency: 'GTQ',
        },
        undefined,
      );

    expect(await ok(credit('k-gone'))).toMatchObject({
      kind: 'return-credit',
    });
    expect(await refused(credit('k-x'))).toMatchObject({ _tag: 'NotFound' });
  });

  it('derives its permissions from the verbs', () => {
    expect([
      SET_CUSTOMER_PRICES,
      SET_CREDIT_LIMIT,
      RECORD_ACCOUNT_PAYMENT,
      REFUND_CREDIT,
    ]).toEqual([
      'sales-management:customer:set-prices',
      'sales-management:customer:set-credit-limit',
      'sales-management:customer:record-payment',
      'sales-management:customer:refund-credit',
    ]);
  });
});
