import type { DomainEvent } from '@entifix/core';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  AffinityMinOrdersTag,
  PurchaseAffinityTag,
} from '../ports/purchase-affinity.js';
import { makeInMemoryPurchaseAffinity } from '../testing/in-memory-purchase-affinity.js';
import {
  foldCancelledOrder,
  foldCapture,
  foldPaymentConfirmed,
  foldPlacedOrder,
  learnedCompanions,
} from './fold-purchase-affinity.js';

const line = (offeringId: string) => ({
  offeringId,
  name: offeringId,
  specificationId: 'spec-1',
  specificationVersion: 1,
  amount: 10,
  pricePer: 1,
  saleUnit: 'UN',
  quantity: 1,
  lineTotal: 10,
  currency: 'GTQ',
  kind: 'good',
  taxTreatment: 'taxed',
  taxRate: 0.12,
  taxableBase: 9,
  taxAmount: 1,
});

const event = (name: string, offeringIds: string[]): DomainEvent =>
  ({
    id: `o-1:${name}`,
    name,
    at: new Date('2026-11-29T10:00:00Z'),
    data: {
      id: 'o-1',
      vendorId: 'acme',
      groupId: 'g-1',
      paymentMethod: 'card',
      status: 'placed',
      items: offeringIds.map(line),
      sellerTax: {
        taxId: '1',
        legalName: 'Acme',
        taxRegime: 'general',
        establishmentCode: '1',
      },
      netAmount: 9,
      taxAmount: 1,
      totalAmount: 10,
      currency: 'GTQ',
    },
  }) as unknown as DomainEvent;

const world = () => {
  const affinity = makeInMemoryPurchaseAffinity();
  const run = <A, E>(
    effect: Effect.Effect<A, E, PurchaseAffinityTag | AffinityMinOrdersTag>,
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(PurchaseAffinityTag, affinity),
            Layer.succeed(AffinityMinOrdersTag, 2),
          ),
        ),
      ),
    );
  return { affinity, run };
};

const capture = (orderIds: string[]): DomainEvent =>
  ({
    id: 'pay-1:captured',
    name: 'payment.captured',
    at: new Date('2026-11-29T10:00:00Z'),
    data: {
      paymentId: 'pay-1',
      groupId: 'g-1',
      allocations: orderIds.map(orderId => ({
        orderId,
        vendorId: 'acme',
        amount: 10,
        taxableBase: 9,
        taxAmount: 1,
        taxRegime: 'general',
      })),
      amount: 10 * orderIds.length,
      currency: 'GTQ',
      paymentMethod: 'card',
      decidedAt: '2026-11-29T10:00:00.000Z',
    },
  }) as unknown as DomainEvent;

describe('the purchase-affinity folds', () => {
  it('count a placed order’s pairs once it is paid, and take them back on its cancellation', async () => {
    const { affinity, run } = world();

    expect(
      await run(foldPlacedOrder('c', event('order.placed', ['case', 'film']))),
    ).toEqual([{ event: 'order.placed', orderId: 'o-1', outcome: 'recorded' }]);
    expect(affinity.counts.get('acme/case/film')).toBeUndefined();
    expect(await run(foldCapture('c', capture(['o-1', 'o-9'])))).toEqual([
      { event: 'payment.captured', orderId: 'o-1', outcome: 'counted' },
      { event: 'payment.captured', orderId: 'o-9', outcome: 'awaitingLines' },
    ]);
    expect(affinity.counts.get('acme/case/film')).toBe(1);
    expect(
      await run(
        foldCancelledOrder('c', event('order.cancelled', ['case', 'film'])),
      ),
    ).toEqual([
      { event: 'order.cancelled', orderId: 'o-1', outcome: 'uncounted' },
    ]);
    expect(affinity.counts.get('acme/case/film')).toBe(0);
  });

  it('count an order its seller confirmed paid', async () => {
    const { affinity, run } = world();
    await run(foldPlacedOrder('c', event('order.placed', ['case', 'film'])));

    expect(
      await run(
        foldPaymentConfirmed(
          'c',
          event('order.payment-confirmed', ['case', 'film']),
        ),
      ),
    ).toEqual([
      {
        event: 'order.payment-confirmed',
        orderId: 'o-1',
        outcome: 'counted',
      },
    ]);
    expect(affinity.counts.get('acme/film/case')).toBe(1);
  });

  it('refuse a payload that is no order or no payment, for redelivery to quarantine', async () => {
    const { run } = world();

    for (const fold of [
      foldPlacedOrder('c', { ...event('order.placed', []), data: {} }),
      foldCapture('c', { ...capture([]), data: {} }),
    ])
      expect(await run(Effect.flip(fold))).toMatchObject({ _tag: 'Invalid' });
  });

  it('answer what was learned only above the configured threshold', async () => {
    const { run } = world();
    const twice = (id: string) => ({
      ...event('order.placed', ['case', 'film']),
      id,
      data: {
        ...(event('order.placed', ['case', 'film']).data as object),
        id,
      },
    });
    await run(foldPlacedOrder('c', twice('o-1')));
    await run(foldCapture('c', capture(['o-1'])));

    expect(await run(learnedCompanions('case'))).toEqual([]);
    await run(foldPlacedOrder('c', twice('o-2')));
    await run(foldCapture('c', { ...capture(['o-2']), id: 'pay-2:captured' }));
    expect(await run(learnedCompanions('case'))).toEqual(['film']);
  });
});
