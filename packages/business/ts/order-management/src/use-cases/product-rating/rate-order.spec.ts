import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../../entities/checkout-group/index.js';
import { ProductOrder } from '../../entities/product-order/index.js';
import {
  CheckoutGroupStoreTag,
  ProductOrderStoreTag,
} from '../../ports/product-order-store.js';
import { ProductRatingStoreTag } from '../../ports/product-rating-store.js';
import { makeInMemoryProductRatingStore } from '../../testing/in-memory-product-rating-store.js';
import { digestOf } from '../../values/cancel-capability.js';
import { OrderItem } from '../../values/order-item.js';
import { rateOrderAsBuyer } from './rate-order.js';

const NOW = new Date('2026-12-03T12:00:00.000Z');
const NONCE = 'nonce-1';

const anOrder = (status = 'fulfilled') =>
  Object.assign(new ProductOrder('buyer-1'), {
    id: 'ord-1',
    vendorId: 'v-1',
    groupId: 'g-1',
    status,
    items: [new OrderItem('lamp', 'Lámpara', 1, 1050, 'GTQ')],
  }) as ProductOrder;

const world = (stored: ProductOrder | null = anOrder()) => {
  const order = stored ?? undefined;
  const ratings = makeInMemoryProductRatingStore();
  const layer = Layer.mergeAll(
    Layer.succeed(ProductOrderStoreTag, {
      get: (id: string) =>
        Effect.succeed(
          order !== undefined && id === order.id ? order : undefined,
        ),
    } as never),
    Layer.succeed(CheckoutGroupStoreTag, {
      get: (id: string) =>
        Effect.succeed(
          id === 'g-1'
            ? Object.assign(new CheckoutGroup(), {
                id: 'g-1',
                cancelDigest: digestOf(NONCE),
                receiptEndsAt: new Date(NOW.getTime() + 86_400_000),
              })
            : undefined,
        ),
    } as never),
    Layer.succeed(ProductRatingStoreTag, ratings.store),
  );
  const rate = (offeringId: string, stars: number, nonce = NONCE) =>
    Effect.runPromise(
      Effect.result(
        Effect.provide(
          rateOrderAsBuyer({
            orderId: 'ord-1',
            nonce,
            payload: { ratings: [{ offeringId, stars }] },
            now: NOW,
          }),
          layer,
        ),
      ),
    );
  return { ratings, rate };
};

const codeOf = (outcome: { _tag: string; failure?: unknown }) =>
  outcome._tag === 'Failure'
    ? (outcome.failure as { code: string }).code
    : 'success';

describe('a buyer rating a fulfilled order (ADR 0094)', () => {
  it('rates each product with the receipt’s capability, and again in place', async () => {
    const { rate, ratings } = world();

    expect(await rate('lamp', 4)).toMatchObject({
      success: [{ id: 'ord-1:lamp', stars: 4, version: 1, vendorId: 'v-1' }],
    });
    expect(await rate('lamp', 5)).toMatchObject({
      success: [{ stars: 5, version: 2 }],
    });
    expect(ratings.ratings.size).toBe(1);
  });

  it('refuses a stranger, an order not yet received, and a product it did not sell', async () => {
    expect(codeOf(await world().rate('lamp', 4, 'forged'))).toBe(
      'cancelNotAuthorized',
    );
    expect(codeOf(await world(null).rate('lamp', 4))).toBe(
      'cancelNotAuthorized',
    );
    expect(codeOf(await world(anOrder('dispatched')).rate('lamp', 4))).toBe(
      'orderNotRatable',
    );
    expect(codeOf(await world().rate('chair', 4))).toBe('ratingLineUnknown');
  });
});
