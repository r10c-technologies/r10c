import type { DomainEvent } from '@entifix/core';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { Agreement } from '../entities/agreement/index.js';
import {
  type FoldOutcome,
  type SaleHalf,
  SaleJoinTag,
} from '../ports/settlement-ports.js';
import {
  foldCancellation,
  foldCapture,
  foldConfirmedOrder,
  foldPlacedOrder,
  foldRefund,
  foldReturn,
} from './fold-sale.js';

const eventOf = (name: string, data: unknown): DomainEvent => ({
  name,
  id: `${name}:1`,
  source: 'spec',
  at: '2026-10-25T12:00:00.000Z',
  correlationId: 'o-1',
  data,
});

const payment = {
  paymentId: 'pay-1',
  groupId: 'g-1',
  allocations: [
    {
      orderId: 'o-1',
      vendorId: 'v-1',
      amount: 40,
      taxableBase: 0,
      taxAmount: 0,
      taxRegime: 'general',
    },
  ],
  amount: 40,
  currency: 'GTQ',
  paymentMethod: 'card',
  decidedAt: '2026-10-25T12:00:00.000Z',
};

const order = {
  id: 'o-1',
  vendorId: 'v-1',
  groupId: 'g-1',
  paymentMethod: 'card',
  status: 'placed',
  // The whole fact the contract requires (ADR 0078 §2); the fold reads only
  // the vendor, the lines' price and the channel.
  items: [
    {
      offeringId: 'off-1',
      name: 'Cog',
      specificationId: 'spec-1',
      specificationVersion: 1,
      amount: 10,
      pricePer: 1,
      saleUnit: 'UN',
      quantity: 2,
      lineTotal: 20,
      currency: 'GTQ',
      kind: 'good',
      taxTreatment: 'taxed',
      taxRate: 1200,
      taxableBase: 18,
      taxAmount: 2,
    },
  ],
  sellerTax: {
    taxId: '10000003',
    legalName: 'Demo, S.A.',
    taxRegime: 'general',
    establishmentCode: '1',
  },
  netAmount: 18,
  taxAmount: 2,
  totalAmount: 20,
  currency: 'GTQ',
};

const joinThat = (outcome: FoldOutcome) => {
  const contributed: Array<{
    eventId: string;
    orderId: string;
    half: SaleHalf;
  }> = [];
  const layer = Layer.succeed(SaleJoinTag, {
    agreementsFor: () =>
      Effect.succeed(new Map([['v-1', new Agreement('v-1', 1000)]])),
    contribute: (claim, orderId, half) =>
      Effect.sync(() => {
        contributed.push({ eventId: claim.eventId, orderId, half });
        return outcome;
      }),
  });
  const run = <A, E>(effect: Effect.Effect<A, E, SaleJoinTag>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  return { run, contributed };
};

describe('the five folds', () => {
  it('prices a payment-link order when its payment is confirmed, never when placed (ADR 0092 §5)', async () => {
    const { run, contributed } = joinThat({
      kind: 'written',
      folded: 1,
      reversed: 0,
    });
    const link = { ...order, paymentMethod: 'link', totalAmount: 30 };

    const placed = await run(
      foldPlacedOrder('settlement.order.placed', eventOf('order.placed', link)),
    );
    const confirmed = await run(
      foldConfirmedOrder(
        'settlement.order.payment-confirmed',
        eventOf('order.payment-confirmed', link),
      ),
    );

    expect(placed).toMatchObject([{ outcome: { kind: 'waiting' } }]);
    expect(confirmed).toMatchObject([
      { event: 'order.payment-confirmed', outcome: { kind: 'written' } },
    ]);
    expect(contributed).toHaveLength(1);
    expect(contributed[0]?.half).toMatchObject({ paymentMethod: 'link' });
  });

  it('prices a vendor’s order through their agreement, and names a vendor with none', async () => {
    const { run, contributed } = joinThat({
      kind: 'written',
      folded: 1,
      reversed: 0,
    });

    const report = await run(
      foldPlacedOrder(
        'settlement.order.placed',
        eventOf('order.placed', order),
      ),
    );
    const unpriced = await run(
      foldPlacedOrder(
        'settlement.order.placed',
        eventOf('order.placed', { ...order, id: 'o-2', vendorId: 'v-2' }),
      ),
    );

    expect(report).toMatchObject([
      {
        event: 'order.placed',
        outcome: { kind: 'written', folded: 1 },
        unpriced: [],
      },
    ]);
    expect(contributed[0]?.half).toEqual({
      commissions: [
        {
          vendorId: 'v-1',
          saleAmount: 20,
          commissionAmount: 2,
          currency: 'GTQ',
        },
      ],
      unpriced: [],
      paymentMethod: 'card',
    });
    expect(unpriced).toMatchObject([{ unpriced: ['v-2'] }]);
  });

  it('prices a counter sale at its channel’s rate', async () => {
    const { run, contributed } = joinThat({ kind: 'waiting' });

    await run(
      foldPlacedOrder(
        'c',
        eventOf('order.placed', {
          ...order,
          channel: { type: 'counter' },
        }),
      ),
    );

    // The channel rides the placement, which decides who holds the money
    // (#781): a counter sale is in the vendor's till.
    expect(contributed[0]?.half).toMatchObject({
      unpriced: [],
      paymentMethod: 'card',
      channelType: 'counter',
    });
  });

  it('joins the capture on its decision time, the cancellation on its event time, the refund on its own', async () => {
    const { run, contributed } = joinThat({
      kind: 'written',
      folded: 0,
      reversed: 2,
    });

    await run(foldCapture('c', eventOf('payment.captured', payment)));
    await run(foldCancellation('c', eventOf('order.cancelled', order)));
    await run(
      foldRefund(
        'c',
        eventOf('payment.refunded', {
          ...payment,
          decidedAt: '2026-10-26T00:00:00.000Z',
        }),
      ),
    );

    await run(
      foldCapture(
        'c',
        eventOf('payment.captured', { ...payment, paymentMethod: 'cod' }),
      ),
    );

    expect(contributed.map(entry => entry.half)).toEqual([
      { decidedAt: '2026-10-25T12:00:00.000Z', captured: 40 },
      { cancelledAt: '2026-10-25T12:00:00.000Z' },
      { refundedAt: '2026-10-26T00:00:00.000Z', refunded: 40 },
      // A courier's collection carries no holder: the placement decides it.
      { decidedAt: '2026-10-25T12:00:00.000Z', captured: 40 },
    ]);
  });

  it('folds a capture into every order it allocated, each on its own claim', async () => {
    const { run, contributed } = joinThat({ kind: 'waiting' });

    const reports = await run(
      foldCapture(
        'c',
        eventOf('payment.captured', {
          ...payment,
          allocations: [
            {
              orderId: 'o-1',
              vendorId: 'v-1',
              amount: 30,
              taxableBase: 0,
              taxAmount: 0,
              taxRegime: 'general',
            },
            {
              orderId: 'o-2',
              vendorId: 'v-2',
              amount: 10,
              taxableBase: 0,
              taxAmount: 0,
              taxRegime: 'general',
            },
          ],
        }),
      ),
    );

    expect(reports.map(entry => entry.orderId)).toEqual(['o-1', 'o-2']);
    expect(contributed.map(entry => entry.eventId)).toEqual([
      'payment.captured:1#o-1',
      'payment.captured:1#o-2',
    ]);
  });

  it('answers a redelivery and a half still waiting without writing', async () => {
    const duplicate = joinThat({ kind: 'duplicate' });
    const waiting = joinThat({ kind: 'waiting' });

    expect(
      await duplicate.run(
        foldCapture('c', eventOf('payment.captured', payment)),
      ),
    ).toMatchObject([{ outcome: { kind: 'duplicate' }, unpriced: [] }]);
    expect(
      await waiting.run(foldCapture('c', eventOf('payment.captured', payment))),
    ).toMatchObject([{ outcome: { kind: 'waiting' }, unpriced: [] }]);
  });

  it('reverses a return by its own share, and leaves its refund to it', async () => {
    const { run, contributed } = joinThat({
      kind: 'written',
      folded: 0,
      reversed: 1,
    });

    const reversed = await run(
      foldReturn(
        'c',
        eventOf('order.returned', {
          ...order,
          status: 'partially-returned',
          return: {
            id: 'ret-1',
            amount: 10,
            taxableBase: 9,
            taxAmount: 1,
            currency: 'GTQ',
            lines: [
              {
                offeringId: 'off-1',
                quantity: 1,
                amount: 10,
                taxableBase: 9,
                taxAmount: 1,
              },
            ],
          },
        }),
      ),
    );
    const refund = await run(
      foldRefund(
        'c',
        eventOf('payment.refunded', {
          ...payment,
          refundCause: 'return',
          returnId: 'ret-1',
        }),
      ),
    );

    expect(reversed).toMatchObject([
      { event: 'order.returned', orderId: 'o-1' },
    ]);
    expect(refund).toEqual([]);
    expect(contributed.map(entry => entry.half)).toEqual([
      {
        returnId: 'ret-1',
        returnedAt: '2026-10-25T12:00:00.000Z',
        returned: 10,
      },
    ]);
  });
});
