import { IdempotencyKeyTag } from '@entifix/business';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../../entities/checkout-group/index.js';
import { ProductOrder } from '../../entities/product-order/index.js';
import {
  type ProductOrderStore,
  ProductOrderStoreTag,
} from '../../ports/product-order-store.js';
import { ReturnRequestStoreTag } from '../../ports/return-request-store.js';
import { makeInMemoryOrderStores } from '../../testing/in-memory-product-order-store.js';
import { makeInMemoryReturnRequestStore } from '../../testing/in-memory-return-request-store.js';
import { aReturnRequest } from '../../testing/return-request-store.contract.js';
import { OrderItem } from '../../values/order-item.js';
import {
  claimReturn,
  RecordReturnUC,
  releaseReturn,
  RETURN_PRODUCT_ORDER,
  RETURN_RECIPE,
  type ReturnClaimPayload,
  returnInput,
  returnOrderAsStaff,
  ReturnWindow,
  settleReturn,
} from './product-return.uc.js';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const DAY = 86_400_000;

/** Two units of a lamp at 10.50 each, a kit and a box of screws by presentation. */
const items = () => [
  Object.assign(new OrderItem('lamp', 'Lámpara', 2, 1050, 'GTQ'), {
    saleUnit: 'UN',
    lineTotal: 2100,
    taxableBase: 1875,
    taxAmount: 225,
  }),
  Object.assign(new OrderItem('kit', 'Kit', 3, 900, 'GTQ'), {
    saleUnit: 'UN',
    lineTotal: 2700,
    taxableBase: 2411,
    taxAmount: 289,
    kitComponents: [
      {
        offeringId: 'nail',
        quantity: 30,
        stockOfferingId: 'nail',
        stockUnit: 'UN',
        stockQuantity: 30,
      },
    ],
  }),
  Object.assign(new OrderItem('box', 'Caja', 2, 500, 'GTQ'), {
    saleUnit: 'UN',
    lineTotal: 1000,
    taxableBase: 893,
    taxAmount: 107,
    stockOfferingId: 'screw',
    stockUnit: 'UN',
    stockQuantity: 200,
  }),
];

const anOrder = (extra: Partial<ProductOrder> = {}) =>
  Object.assign(new ProductOrder('buyer-1'), {
    id: 'ord-1',
    number: 'ABCD-EFGH',
    vendorId: 'v-1',
    groupId: 'g-1',
    paymentMethod: 'account',
    customerId: 'k-1',
    status: 'fulfilled',
    currency: 'GTQ',
    fulfilledAt: new Date(NOW.getTime() - 3 * DAY),
    items: items(),
    ...extra,
  }) as ProductOrder;

const prepare = (
  payload: { lines: { itemIndex: number; quantity: number }[]; reason: string },
  order = anOrder(),
) =>
  Effect.runPromise(
    Effect.result(
      RecordReturnUC.prepare({
        order,
        payload,
        recordedBy: 'staff-1',
        now: NOW,
        windowDays: 30,
      }),
    ),
  );

describe('RecordReturnUC.prepare', () => {
  it('prices each line against what earlier returns hold, its stock with it', async () => {
    const result = await prepare({
      lines: [
        { itemIndex: 0, quantity: 1 },
        { itemIndex: 1, quantity: 1 },
        { itemIndex: 2, quantity: 1 },
      ],
      reason: '  No funcionó ',
    });

    expect(result._tag).toBe('Success');
    const priced = (
      result as {
        success: import('../../entities/product-return/index.js').ProductReturn;
      }
    ).success;
    expect(priced).toMatchObject({
      orderId: 'ord-1',
      orderNumber: 'ABCD-EFGH',
      vendorId: 'v-1',
      groupId: 'g-1',
      paymentMethod: 'account',
      customerId: 'k-1',
      currency: 'GTQ',
      reason: 'No funcionó',
      recordedBy: 'staff-1',
      amount: 1050 + 900 + 500,
      taxableBase: 937 + 803 + 446,
      taxAmount: 112 + 96 + 53,
    });
    expect(priced.lines[1]?.kitComponents).toEqual([
      {
        offeringId: 'nail',
        quantity: 10,
        stockOfferingId: 'nail',
        stockUnit: 'UN',
        stockQuantity: 10,
      },
    ]);
    expect(priced.lines[2]).toMatchObject({
      stockOfferingId: 'screw',
      stockQuantity: 100,
    });
    expect(priced.lines[0]?.kitComponents).toBeUndefined();
  });

  it('refuses an order not handed over, a closed window, and a return of nothing or too much', async () => {
    const refusal = async (
      payload: Parameters<typeof prepare>[0],
      order?: ProductOrder,
    ) => {
      const result = await prepare(payload, order);
      return result._tag === 'Failure' ? result.failure : undefined;
    };
    const one = { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' };

    expect(await refusal(one, anOrder({ status: 'dispatched' }))).toMatchObject(
      { code: 'orderNotReturnable', standing: 'dispatched' },
    );
    expect(
      await refusal(
        one,
        anOrder({ fulfilledAt: new Date(NOW.getTime() - 31 * DAY) }),
      ),
    ).toMatchObject({ code: 'returnWindowClosed', windowDays: 30 });
    expect(await refusal({ lines: [], reason: '' })).toMatchObject({
      code: 'returnInvalid',
      problem: 'empty',
    });
    expect(
      await refusal({
        lines: [
          { itemIndex: 0, quantity: 1 },
          { itemIndex: 0, quantity: 1 },
        ],
        reason: '',
      }),
    ).toMatchObject({ problem: 'duplicate', itemIndex: 0 });
    expect(
      await refusal({ lines: [{ itemIndex: 9, quantity: 1 }], reason: '' }),
    ).toMatchObject({ problem: 'unknownLine', itemIndex: 9 });
    expect(
      await refusal({ lines: [{ itemIndex: 0, quantity: 3 }], reason: '' }),
    ).toMatchObject({ problem: 'exceeds', itemIndex: 0 });
    expect(
      await refusal(
        { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
        anOrder({
          items: [
            Object.assign(new OrderItem('free', 'Regalo', 3, 0, 'GTQ'), {
              saleUnit: 'UN',
              lineTotal: 0,
            }),
          ],
        }),
      ),
    ).toMatchObject({ problem: 'noValue' });
  });

  it('dates the window from the sale when the order holds no delivery stamp', async () => {
    const result = await prepare(
      { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
      anOrder({
        fulfilledAt: undefined,
        placedAt: new Date(NOW.getTime() - 40 * DAY),
      }),
    );
    const undated = await prepare(
      { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
      anOrder({ fulfilledAt: undefined, placedAt: undefined }),
    );

    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { code: 'returnWindowClosed' },
    });
    expect(undated._tag).toBe('Success');
  });

  it('derives its permission from the verb', () => {
    expect(RETURN_PRODUCT_ORDER).toBe('order-management:product-order:return');
  });
});

/** The in-memory store with a fulfilled order, and the flows started. */
const world = async () => {
  const stores = makeInMemoryOrderStores();
  const started: { recipe: string; input: unknown; key: string }[] = [];
  const requests = makeInMemoryReturnRequestStore();
  const layer = Layer.mergeAll(
    Layer.succeed(ProductOrderStoreTag, stores.orders),
    Layer.succeed(ReturnRequestStoreTag, requests),
    Layer.succeed(ReturnWindow, { days: 30 }),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input, key) => {
        started.push({ recipe, input, key });
        return acceptedAnswer(`flow-${String(started.length)}`);
      }),
    ),
  );
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E>,
    );
  await run(
    stores.groups.open(
      Object.assign(new CheckoutGroup(), { id: 'g-1' }),
      undefined,
    ),
  );
  await run(stores.orders.place(anOrder({ status: 'pending' }), undefined));
  for (const move of ['confirm', 'mark-dispatched', 'close-fulfilled'] as const)
    await run(stores.orders.move('ord-1', move, undefined));
  return { run, started, orders: stores.orders, requests };
};

const vendor = { kind: 'vendor', organizationId: 'v-1' } as const;

describe('returnOrderAsStaff', () => {
  it('starts the return flow from the priced return, keyed on the request', async () => {
    const { run, started } = await world();

    const answer = await run(
      returnOrderAsStaff({
        orderId: 'ord-1',
        scope: vendor,
        payload: { lines: [{ itemIndex: 0, quantity: 1 }], reason: 'Roto' },
        recordedBy: 'staff-1',
        now: new Date(),
      }).pipe(Effect.provideService(IdempotencyKeyTag, 'request-1')),
    );
    const keyless = await run(
      returnOrderAsStaff({
        orderId: 'ord-1',
        scope: { kind: 'unscoped' },
        payload: { lines: [{ itemIndex: 2, quantity: 2 }], reason: '' },
        recordedBy: 'op-1',
        now: new Date(),
      }),
    );

    expect(answer.flowId).toBe('flow-1');
    expect(keyless.flowId).toBe('flow-2');
    expect(started[0]).toMatchObject({
      recipe: RETURN_RECIPE,
      key: 'return:ord-1:request-1',
      input: {
        orderId: 'ord-1',
        orderNumber: 'ABCD-EFGH',
        vendorId: 'v-1',
        paymentMethod: 'account',
        customerId: 'k-1',
        buyerId: 'buyer-1',
        amount: 1050,
        currency: 'GTQ',
        reason: 'Roto',
        lines: [
          {
            itemIndex: 0,
            offeringId: 'lamp',
            unit: 'UN',
            quantity: 1,
            prior: 0,
            amount: 1050,
          },
        ],
      },
    });
    const keyed = started[1] as { key: string; input: { returnId: string } };
    expect(keyed.key).toBe(`return:ord-1:${keyed.input.returnId}`);
  });

  it('finds no order outside the caller’s scope', async () => {
    const { run } = await world();
    const refused = (
      scope: Parameters<typeof returnOrderAsStaff>[0]['scope'],
      orderId = 'ord-1',
    ) =>
      run(
        Effect.flip(
          returnOrderAsStaff({
            orderId,
            scope,
            payload: { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
            recordedBy: 's',
            now: new Date(),
          }),
        ),
      );

    for (const scope of [
      { kind: 'vendor', organizationId: 'v-2' },
      { kind: 'buyer', partyId: 'buyer-1' },
      { kind: 'nothing' },
    ] as const)
      expect(await refused(scope)).toMatchObject({ _tag: 'NotFound' });
    expect(await refused(vendor, 'nope')).toMatchObject({ _tag: 'NotFound' });
  });
});

describe('the return flow’s steps', () => {
  /** The claim a started flow carries, read back off what it was started with. */
  const claimOf = (input: unknown): ReturnClaimPayload =>
    input as ReturnClaimPayload;

  it('claims, settles and announces a return, and releases one a refund refused', async () => {
    const { run, started, orders, requests } = await world();
    const start = (itemIndex: number, quantity: number) =>
      run(
        returnOrderAsStaff({
          orderId: 'ord-1',
          scope: vendor,
          payload: { lines: [{ itemIndex, quantity }], reason: '' },
          recordedBy: 's',
          now: new Date(),
        }),
      );
    await start(0, 1);
    const first = claimOf(started[0]?.input);

    const claimed = await run(claimReturn(first, 'c-1'));
    const replayed = await run(claimReturn(first, 'c-1'));
    const settled = await run(settleReturn(first.returnId, 's-1'));
    await start(1, 3);
    const second = claimOf(started[1]?.input);
    await run(claimReturn(second, undefined));
    // A buyer's request the released return answered.
    await run(requests.open(aReturnRequest('rq-1', 'ord-1')));
    await run(
      requests.decide('rq-1', {
        status: 'accepted',
        at: new Date(),
        mode: 'pickup',
        returnId: second.returnId,
      }),
    );
    const released = await run(releaseReturn(second.returnId));
    const lapsed = await run(requests.get('rq-1'));
    await start(2, 1);
    // An order with no customer on it: a sale not on account.
    const anonymous: ProductOrderStore = {
      ...orders,
      get: orderId =>
        Effect.map(orders.get(orderId), order =>
          Object.assign(order as ProductOrder, { customerId: undefined }),
        ),
    };
    const boxed = await run(
      claimReturn(claimOf(started[2]?.input), undefined).pipe(
        Effect.provideService(ProductOrderStoreTag, anonymous),
      ),
    );

    expect(claimed).toMatchObject({
      id: first.returnId,
      status: 'pending',
      amount: 1050,
      taxableBase: 937,
      taxAmount: 112,
      customerId: 'k-1',
      reason: '',
    });
    expect(claimed.lines[0]).toMatchObject({ saleUnit: 'UN', quantity: 1 });
    expect(replayed.id).toBe(first.returnId);
    expect(settled.status).toBe('settled');
    expect(released).toBe(true);
    expect(lapsed?.status).toBe('lapsed');
    expect(boxed.customerId).toBeUndefined();
    expect(boxed.lines[0]).toMatchObject({
      stockOfferingId: 'screw',
      stockQuantity: 100,
    });
    expect(await run(orders.get('ord-1'))).toMatchObject({
      status: 'partially-returned',
      returnedAmount: 1050,
    });
    expect(
      await run(Effect.flip(settleReturn(second.returnId, undefined))),
    ).toMatchObject({ _tag: 'NotFound' });
  });

  it('refuses a claim on a moved line, an order no longer returnable, or none at all', async () => {
    const { run, started, orders } = await world();
    const start = () =>
      run(
        returnOrderAsStaff({
          orderId: 'ord-1',
          scope: vendor,
          payload: { lines: [{ itemIndex: 0, quantity: 2 }], reason: '' },
          recordedBy: 's',
          now: new Date(),
        }),
      );
    await start();
    await start();
    const [a, b] = started.map(entry => claimOf(entry.input));
    await run(claimReturn(a as ReturnClaimPayload, undefined));

    expect(
      await run(Effect.flip(claimReturn(b as ReturnClaimPayload, undefined))),
    ).toMatchObject({ code: 'returnStale', orderId: 'ord-1' });
    expect(
      await run(
        Effect.flip(
          claimReturn(
            { ...(a as ReturnClaimPayload), orderId: 'nope' },
            undefined,
          ),
        ),
      ),
    ).toMatchObject({ _tag: 'NotFound' });

    const gone: ProductOrderStore = {
      ...orders,
      claimReturn: () => Effect.succeed({ _tag: 'notFound' }),
    };
    const closed: ProductOrderStore = {
      ...orders,
      claimReturn: () =>
        Effect.succeed({ _tag: 'notReturnable', standing: 'returned' }),
    };
    expect(
      await run(
        Effect.flip(
          claimReturn(b as ReturnClaimPayload, undefined).pipe(
            Effect.provideService(ProductOrderStoreTag, gone),
          ),
        ),
      ),
    ).toMatchObject({ _tag: 'NotFound' });
    expect(
      await run(
        Effect.flip(
          claimReturn(b as ReturnClaimPayload, undefined).pipe(
            Effect.provideService(ProductOrderStoreTag, closed),
          ),
        ),
      ),
    ).toMatchObject({ code: 'orderNotReturnable', standing: 'returned' });
  });

  it('carries no customer or buyer the order does not name', () => {
    const order = anOrder({ customerId: undefined, buyerId: undefined });
    const priced = Effect.runSync(
      RecordReturnUC.prepare({
        order,
        payload: { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
        recordedBy: 's',
        now: NOW,
        windowDays: 30,
      }),
    );
    const input = returnInput(priced, order);

    expect(input).not.toHaveProperty('customerId');
    expect(input).not.toHaveProperty('buyerId');
    expect(input.lines[0]).not.toHaveProperty('stockOfferingId');
  });
});
