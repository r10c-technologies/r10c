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

describe('the purchase-affinity folds', () => {
  it('count a placed order’s pairs and take them back on its cancellation', async () => {
    const { affinity, run } = world();

    expect(
      await run(foldPlacedOrder('c', event('order.placed', ['case', 'film']))),
    ).toEqual({ event: 'order.placed', orderId: 'o-1', outcome: 'counted' });
    expect(affinity.counts.get('acme/case/film')).toBe(1);
    expect(
      await run(
        foldCancelledOrder('c', event('order.cancelled', ['case', 'film'])),
      ),
    ).toEqual({
      event: 'order.cancelled',
      orderId: 'o-1',
      outcome: 'uncounted',
    });
    expect(affinity.counts.get('acme/case/film')).toBe(0);
  });

  it('write nothing for an order of one offering, either way', async () => {
    const { affinity, run } = world();

    expect(
      await run(foldPlacedOrder('c', event('order.placed', ['case', 'case']))),
    ).toMatchObject({ outcome: 'single' });
    expect(
      await run(foldCancelledOrder('c', event('order.cancelled', ['case']))),
    ).toMatchObject({ outcome: 'single' });
    expect(affinity.counts.size).toBe(0);
  });

  it('refuse a payload that is no order, for redelivery to quarantine', async () => {
    const { run } = world();

    const failure = await run(
      Effect.flip(
        foldPlacedOrder('c', { ...event('order.placed', []), data: {} }),
      ),
    );

    expect(failure).toMatchObject({ _tag: 'Invalid' });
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

    expect(await run(learnedCompanions('case'))).toEqual([]);
    await run(foldPlacedOrder('c', twice('o-2')));
    expect(await run(learnedCompanions('case'))).toEqual(['film']);
  });
});
