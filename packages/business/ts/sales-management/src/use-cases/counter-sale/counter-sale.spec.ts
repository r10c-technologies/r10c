import { EntityRepositoryFactoryTag } from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  type PublishedPrice,
  PublishedPriceReaderTag,
} from '@r10c/business-ts-catalog-contracts';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  type FlowCoordinatorScript,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../../entities/customer/index.js';
import { SalesChannel } from '../../entities/sales-channel/index.js';
import {
  counterBuyerTax,
  customerBuyerTax,
  mergedLines,
  sellAtCounter,
  validateSalesChannel,
} from './counter-sale.js';

const channelOf = (id: string, status: string, type = 'counter') =>
  Object.assign(new SalesChannel(), { id, name: `Till ${id}`, type, status });

/** Sold one piece at a time, priced for one (ADR 0082). */
const ONE_PIECE = {
  saleUnit: 'UN',
  quantityStep: 1,
  quantityMinimum: 1,
  pricePer: 1,
} as const;

const prices: Record<string, PublishedPrice> = {
  mine: {
    offeringId: 'mine',
    name: 'Taza de cerámica',
    description: 'Esmaltada a mano.',
    vendorId: 'org-1',
    amount: 500,
    currency: 'GTQ',
    specificationId: 'spec-mine',
    specificationVersion: 3,
    ...ONE_PIECE,
  },
  plain: {
    offeringId: 'plain',
    name: 'Clavo',
    vendorId: 'org-1',
    amount: 5,
    currency: 'GTQ',
    specificationId: 'spec-plain',
    specificationVersion: 1,
    ...ONE_PIECE,
  },
  // Sold by the half metre from one metre: two units of the scale is 2 mm.
  cable: {
    offeringId: 'cable',
    name: 'Cable',
    vendorId: 'org-1',
    amount: 4500,
    currency: 'GTQ',
    specificationId: 'spec-cable',
    specificationVersion: 1,
    saleUnit: 'M',
    quantityStep: 500,
    quantityMinimum: 1000,
    pricePer: 1,
  },
  // Q5 a nail, Q4 each from two: the whole line steps down (ADR 0082 §8).
  tiered: {
    offeringId: 'tiered',
    name: 'Clavo por volumen',
    vendorId: 'org-1',
    amount: 500,
    tiers: [{ from: 2, amount: 400 }],
    currency: 'GTQ',
    specificationId: 'spec-tiered',
    specificationVersion: 1,
    ...ONE_PIECE,
  },
  // A box of a hundred nails, drawing on the loose ones (ADR 0082 §7).
  box: {
    offeringId: 'box',
    name: 'Caja de 100 clavos',
    vendorId: 'org-1',
    amount: 4000,
    currency: 'GTQ',
    specificationId: 'spec-box',
    specificationVersion: 1,
    stockOfferingId: 'tiered',
    stockFactor: 100,
    stockUnit: 'UN',
    ...ONE_PIECE,
  },
  // A hammer and a box of nails at one price (ADR 0086).
  kit: {
    offeringId: 'kit',
    name: 'Kit de martillo',
    vendorId: 'org-1',
    amount: 9000,
    currency: 'GTQ',
    specificationId: 'spec-kit',
    specificationVersion: 1,
    kitComponents: [
      {
        offeringId: 'tiered',
        quantity: 2,
        stockOfferingId: 'tiered',
        stockUnit: 'UN',
        stockQuantity: 2,
      },
    ],
    // What it is sold as, which the line keeps (ADR 0079).
    characteristics: [
      { label: 'Peso', value: '2', valueType: 'number', unit: 'kg' },
    ],
    variantValues: [{ axis: 'color', value: 'Rojo' }],
    ...ONE_PIECE,
  },
  theirs: {
    offeringId: 'theirs',
    name: 'Plato',
    vendorId: 'org-2',
    amount: 9,
    currency: 'GTQ',
    specificationId: 'spec-theirs',
    specificationVersion: 1,
    ...ONE_PIECE,
  },
};

const customerOf = (
  id: string,
  status: 'active' | 'retired' = 'active',
  prices?: Customer['prices'],
) =>
  Object.assign(new Customer(`Cliente ${id}`), {
    id,
    status,
    taxIdType: 'nit',
    taxId: '12345679',
    ...(prices === undefined ? {} : { prices }),
  });

const CUSTOMERS = [
  // Q3 a cup where the list says Q5; Q4.50 a nail, dearer than its tier.
  customerOf('k-1', 'active', [
    { offeringId: 'mine', amount: 300 },
    { offeringId: 'tiered', amount: 450 },
  ]),
  customerOf('k-gone', 'retired'),
];

const world = (
  answer:
    | NonNullable<ReturnType<FlowCoordinatorScript>>
    | 'unreachable' = acceptedAnswer('flow-1'),
) => {
  const started: { recipe: string; input: unknown; key: string }[] = [];
  const channels = makeInMemoryEntityRepository([
    channelOf('c-open', 'active'),
    channelOf('c-shut', 'inactive'),
  ]);
  const customers = makeInMemoryEntityRepository(CUSTOMERS);
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: (entity: unknown) =>
        Effect.succeed(entity === Customer ? customers : channels),
    } as never),
    Layer.succeed(PublishedPriceReaderTag, {
      bySku: () => Effect.succeed(undefined),
      priceOf: offeringId => Effect.succeed(prices[offeringId]),
    }),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input, key) => {
        started.push({ recipe, input, key });
        return answer === 'unreachable' ? undefined : answer;
      }),
    ),
  );
  const sale = (
    channelId: string,
    offeringId = 'mine',
    terms: {
      readonly paymentMethod?: 'cash' | 'card' | 'account';
      readonly customerId?: string;
      readonly buyerTax?: {
        readonly idType: string;
        readonly taxId?: string;
        readonly name?: string;
      };
    } = {},
  ) =>
    sellAtCounter({
      organizationId: 'org-1',
      channelId,
      idempotencyKey: 'sale-1',
      sale: {
        paymentMethod: terms.paymentMethod ?? 'cash',
        lines: [{ offeringId, quantity: 2 }],
        ...(terms.customerId === undefined
          ? {}
          : { customerId: terms.customerId }),
        ...(terms.buyerTax === undefined ? {} : { buyerTax: terms.buyerTax }),
      },
    }).pipe(Effect.provide(layer));
  /** The failure a sale ends in. */
  const sell = (
    channelId: string,
    offeringId = 'mine',
    terms: Parameters<typeof sale>[2] = {},
  ) => Effect.runPromise(Effect.flip(sale(channelId, offeringId, terms)));
  const sold = (
    channelId: string,
    offeringId = 'mine',
    terms: Parameters<typeof sale>[2] = {},
  ) => Effect.runPromise(sale(channelId, offeringId, terms));
  return { sell, sold, started };
};

describe('validateSalesChannel', () => {
  it('passes a declared type and status, and names whichever is wrong', () => {
    const open = channelOf('c', 'active');
    const check = (channel: SalesChannel) =>
      Effect.runSync(
        validateSalesChannel(channel).pipe(
          Effect.as(undefined),
          Effect.catch(refusal => Effect.succeed(refusal.reason)),
        ),
      );

    expect(Effect.runSync(validateSalesChannel(open))).toBe(open);
    expect(check(channelOf('c', 'active', 'kiosk'))).toContain('"kiosk"');
    expect(check(channelOf('c', 'paused'))).toContain('"paused"');
  });
});

describe('counterBuyerTax', () => {
  const refusal = (input: Parameters<typeof counterBuyerTax>[0]) =>
    Effect.runSync(
      counterBuyerTax(input).pipe(
        Effect.as(undefined),
        Effect.catch(failure => Effect.succeed(failure.code)),
      ),
    );

  it('documents a NIT the till gave, normalized, and a consumidor final by default', () => {
    expect(
      Effect.runSync(
        counterBuyerTax({ idType: 'nit', taxId: '1234567-9', name: ' Sol ' }),
      ),
    ).toEqual({ idType: 'nit', taxId: '12345679', name: 'Sol' });
    expect(Effect.runSync(counterBuyerTax(undefined))).toMatchObject({
      idType: 'cf',
      taxId: 'CF',
    });
  });

  it('refuses under the codes the storefront and the coordinator use', () => {
    expect(refusal({ idType: 'passport' })).toBe('invalidTaxIdType');
    expect(refusal({ idType: 'nit', taxId: '12345678', name: 'Sol' })).toBe(
      'invalidTaxId',
    );
    expect(refusal({ idType: 'cui', taxId: '12', name: 'Sol' })).toBe(
      'invalidTaxId',
    );
    expect(refusal({ idType: 'nit', taxId: '12345679' })).toBe('missingName');
  });
});

describe('sellAtCounter', () => {
  it('starts the checkout at published prices, with the channel on it, and answers the flow', async () => {
    const { sold, started } = world();

    expect(await sold('c-open')).toMatchObject({ flowId: 'flow-1' });
    expect(started).toEqual([
      {
        recipe: 'checkout',
        key: 'sale-1',
        input: {
          channel: { type: 'counter', id: 'c-open', name: 'Till c-open' },
          // Nothing given at the till: a consumidor final.
          buyerTax: { idType: 'cf', taxId: 'CF', name: '' },
          vendors: [
            {
              vendorId: 'org-1',
              paymentMethod: 'cash',
              lines: [
                {
                  offeringId: 'mine',
                  // Sold under the projection's name, description and
                  // version, like its price (#582, ADR 0079 §3).
                  name: 'Taza de cerámica',
                  description: 'Esmaltada a mano.',
                  specificationId: 'spec-mine',
                  specificationVersion: 3,
                  saleUnit: 'UN',
                  quantity: 2,
                  amount: 500,
                  pricePer: 1,
                  priceSource: 'list',
                  currency: 'GTQ',
                },
              ],
            },
          ],
          totals: [{ currency: 'GTQ', amount: 1000 }],
        },
      },
    ]);
  });

  it('charges the whole line the volume price its quantity reaches, and says where it starts', async () => {
    const { sold, started } = world();

    await sold('c-open', 'tiered');

    const input = started[0]?.input as {
      readonly vendors: readonly {
        readonly lines: readonly Record<string, unknown>[];
      }[];
      readonly totals: unknown;
    };
    expect(input.vendors[0]?.lines[0]).toMatchObject({
      amount: 400,
      tierFrom: 2,
    });
    expect(input.totals).toEqual([{ currency: 'GTQ', amount: 800 }]);
  });

  describe('to a named customer (ADR 0088)', () => {
    type Started = {
      readonly buyerTax: unknown;
      readonly vendors: readonly {
        // On the part it is charged for (ADR 0093 §4).
        readonly customer?: unknown;
        readonly paymentMethod: string;
        readonly lines: readonly Record<string, unknown>[];
      }[];
    };

    it('charges the customer’s own price where it is lower, documented to their NIT', async () => {
      const { sold, started } = world();

      await sold('c-open', 'mine', {
        paymentMethod: 'account',
        customerId: 'k-1',
      });

      const input = started[0]?.input as Started;
      expect(input.vendors[0]?.customer).toEqual({
        id: 'k-1',
        name: 'Cliente k-1',
      });
      expect(input.buyerTax).toEqual({
        idType: 'nit',
        taxId: '12345679',
        name: 'Cliente k-1',
      });
      expect(input.vendors[0]?.paymentMethod).toBe('account');
      expect(input.vendors[0]?.lines[0]).toMatchObject({
        amount: 300,
        priceSource: 'customer',
      });
    });

    it('keeps the volume price where it beats the customer’s own', async () => {
      const { sold, started } = world();

      await sold('c-open', 'tiered', { customerId: 'k-1' });

      expect((started[0]?.input as Started).vendors[0]?.lines[0]).toMatchObject(
        {
          amount: 400,
          tierFrom: 2,
          priceSource: 'tier',
        },
      );
    });

    it('leaves a customer kept as consumidor final, or with no NIT, to the default', () => {
      const cf = Object.assign(new Customer('A'), { taxIdType: 'cf' as const });
      const bare = Object.assign(new Customer('B'), {
        taxIdType: 'cui' as const,
      });

      expect(customerBuyerTax(undefined, cf)).toBeUndefined();
      expect(customerBuyerTax(undefined, undefined)).toBeUndefined();
      expect(customerBuyerTax(undefined, bare)).toEqual({
        idType: 'cui',
        name: 'B',
      });
    });

    it('documents the sale to the NIT the till gave over the customer’s', async () => {
      const { sold, started } = world();

      await sold('c-open', 'mine', {
        customerId: 'k-1',
        buyerTax: { idType: 'cf' },
      });

      expect((started[0]?.input as Started).buyerTax).toMatchObject({
        idType: 'cf',
      });
    });

    it('refuses a sale on account with nobody named, a stranger, and a retired customer', async () => {
      const { sell, started } = world();

      expect(
        await sell('c-open', 'mine', { paymentMethod: 'account' }),
      ).toMatchObject({
        code: 'customerRequired',
      });
      expect(
        await sell('c-open', 'mine', { customerId: 'k-other' }),
      ).toMatchObject({
        _tag: 'NotFound',
      });
      expect(
        await sell('c-open', 'mine', { customerId: 'k-gone' }),
      ).toMatchObject({
        code: 'customerRetired',
      });
      expect(started).toEqual([]);
    });
  });

  it('sells a repeated offering as one line of the summed quantity', async () => {
    expect(
      mergedLines([
        { offeringId: 'a', quantity: 1 },
        { offeringId: 'b', quantity: 2 },
        { offeringId: 'a', quantity: 3 },
      ]),
    ).toEqual([
      { offeringId: 'a', quantity: 4 },
      { offeringId: 'b', quantity: 2 },
    ]);
  });

  it('states what a kit holds, as published', async () => {
    const { sold, started } = world();

    await sold('c-open', 'kit');

    const input = started[0]?.input as {
      readonly vendors: readonly {
        readonly lines: readonly Record<string, unknown>[];
      }[];
    };
    expect(input.vendors[0]?.lines[0]).toMatchObject({
      offeringId: 'kit',
      kitComponents: [{ offeringId: 'tiered', stockQuantity: 2 }],
      characteristics: [
        { label: 'Peso', value: '2', valueType: 'number', unit: 'kg' },
      ],
      variantValues: [{ axis: 'color', value: 'Rojo' }],
    });
  });

  it('states the base a presentation draws on, as published', async () => {
    const { sold, started } = world();

    await sold('c-open', 'box');

    const input = started[0]?.input as {
      readonly vendors: readonly {
        readonly lines: readonly Record<string, unknown>[];
      }[];
    };
    expect(input.vendors[0]?.lines[0]).toMatchObject({
      offeringId: 'box',
      stockOfferingId: 'tiered',
      stockFactor: 100,
      stockUnit: 'UN',
    });
  });

  it('copies no description onto a line whose specification had none', async () => {
    const { sold, started } = world();

    await sold('c-open', 'plain');

    const input = started[0]?.input as {
      readonly vendors: readonly {
        readonly lines: readonly Record<string, unknown>[];
      }[];
    };
    expect(input.vendors[0]?.lines[0]).not.toHaveProperty('description');
    expect(input.vendors[0]?.lines[0]).toMatchObject({
      specificationId: 'spec-plain',
      specificationVersion: 1,
    });
  });

  it('refuses an unknown channel, a retired one, an unpublished offering and somebody else’s', async () => {
    const { sell, started } = world();

    const refusals = await Promise.all([
      sell('c-none'),
      sell('c-shut'),
      sell('c-open', 'ghost'),
      sell('c-open', 'theirs'),
      // 2 in the metre's scale is 2 mm: below the published minimum, refused
      // rather than rounded up to a metre (ADR 0082 §3).
      sell('c-open', 'cable'),
    ]);

    expect(refusals.map(refusal => refusal.code)).toEqual([
      'notFound',
      'channelInactive',
      'invalidBody',
      'notYours',
      'quantityBelowMinimum',
    ]);
    expect(started).toEqual([]);
  });

  it('answers the coordinator’s refusal, and a coordinator it cannot reach, as they are', async () => {
    expect(
      await world({
        status: 403,
        contentType: 'application/problem+json',
        body: {
          type: 'about:blank',
          title: 'notFound',
          status: 404,
          code: 'notFound',
          category: 'notFound',
        },
      }).sell('c-open'),
    ).toMatchObject({ code: 'flowNotStarted', refusal: 'notFound' });
    expect(await world('unreachable').sell('c-open')).toMatchObject({
      _tag: 'UpstreamUnavailable',
      upstream: 'transaction-service',
    });
  });
});
