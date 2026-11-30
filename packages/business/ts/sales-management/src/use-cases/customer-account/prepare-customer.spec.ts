import { EntityRepositoryFactoryTag } from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { prepareCustomer } from './prepare-customer.js';

const stored = Object.assign(new Customer('Sol'), {
  id: 'k-1',
  revision: 1,
  prices: [{ offeringId: 'o', amount: 1 }],
});

const repositories = Layer.succeed(EntityRepositoryFactoryTag, {
  for: () => Effect.succeed(makeInMemoryEntityRepository([stored])),
} as never);

const prepare = (customer: Customer) =>
  Effect.runPromise(
    prepareCustomer(customer, 'org-1').pipe(Effect.provide(repositories)),
  );

describe('prepareCustomer', () => {
  it('carries the stored prices across a save, whatever the body said', async () => {
    const saved = await prepare(
      Object.assign(new Customer('Sol'), {
        id: 'k-1',
        prices: [{ offeringId: 'x', amount: 99 }],
      }),
    );

    expect(saved.prices?.map(row => row.offeringId)).toEqual(['o']);
  });

  it('starts a new customer with no prices, and normalizes their NIT', async () => {
    const saved = await prepare(
      Object.assign(new Customer('Luna'), {
        taxIdType: 'nit' as const,
        taxId: '1234567-9',
        prices: [{ offeringId: 'x', amount: 99 }],
      }),
    );

    expect(saved.prices).toBeUndefined();
    expect(saved.taxId).toBe('12345679');
  });

  it('keeps no number for a consumidor final', async () => {
    const saved = await prepare(
      Object.assign(new Customer('Cielo'), {
        taxIdType: 'cf' as const,
        taxId: 'x',
      }),
    );

    expect(saved.taxId).toBeUndefined();
  });

  it('refuses a fiscal identity a sale could not be documented to', async () => {
    const refused = await Effect.runPromise(
      Effect.flip(
        prepareCustomer(
          Object.assign(new Customer('Sol'), { taxIdType: 'nit' as const }),
          'org-1',
        ),
      ).pipe(Effect.provide(repositories)),
    );

    expect(refused).toMatchObject({ code: 'invalidTaxId' });
  });
});
