import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../../entities/checkout-group/index.js';
import { ProductOrder } from '../../entities/product-order/index.js';
import { BuyerNotifierTag } from '../../ports/buyer-notifier.js';
import {
  CheckoutGroupStoreTag,
  type ProductOrderStore,
  ProductOrderStoreTag,
} from '../../ports/product-order-store.js';
import { makeInMemoryOrderStores } from '../../testing/in-memory-product-order-store.js';
import { makeRecordingBuyerNotifier } from '../../testing/recording-buyer-notifier.js';
import {
  AccessLinkHours,
  StorefrontUrl,
} from '../../values/cancel-capability.js';
import { digestOf } from '../../values/cancel-capability.js';
import { checkoutContactOf } from '../../values/checkout-contact.js';
import { GroupTotal } from '../../values/group-total.js';
import { priceAdjustment } from '../../values/order-adjustment.js';
import { OrderItem } from '../../values/order-item.js';
import type { OrderScope } from '../../values/order-scope.js';
import { confirmPayment } from '../order-flows.js';
import {
  acceptAdjustmentAsBuyer,
  ADJUST_LINES,
  adjustLines,
  AdjustLinesUC,
  AdjustMaxPercentTag,
  adjustmentInput,
  applyAdjustment,
  claimAdjustment,
  failAdjustment,
  rejectAdjustmentAsBuyer,
} from './order-adjustment.uc.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const NONCE = 'nonce-1';
const VENDOR: OrderScope = { kind: 'vendor', organizationId: 'v-1' };

/** 2.5 m of cable at GTQ 40.00 the metre, and a lamp drawn from a base's stock. */
const anOrder = () =>
  Object.assign(new ProductOrder('buyer-1'), {
    id: 'ord-1',
    number: 'ABCD-EFGH',
    vendorId: 'v-1',
    groupId: 'g-1',
    paymentMethod: 'link',
    status: 'pending',
    currency: 'GTQ',
    sellerTaxRegime: 'general',
    totalAmount: 15000,
    items: [
      Object.assign(new OrderItem('cable', 'Cable', 2500, 4000, 'GTQ'), {
        saleUnit: 'M',
        pricePer: 1,
        lineTotal: 10000,
      }),
      Object.assign(new OrderItem('lamp', 'Lámpara', 1, 5000, 'GTQ'), {
        saleUnit: 'UN',
        lineTotal: 5000,
        stockOfferingId: 'lamp-base',
        stockUnit: 'UN',
        stockQuantity: 1,
      }),
    ],
  });

const world = async (
  options: {
    readonly orders?: (real: ProductOrderStore) => ProductOrderStore;
    readonly contact?: boolean;
    readonly mailFails?: boolean;
    readonly receiptClosed?: boolean;
  } = {},
) => {
  const stores = makeInMemoryOrderStores();
  const notifier = makeRecordingBuyerNotifier();
  if (options.mailFails === true) notifier.failNext = 1;
  const started: { recipe: string; input: unknown; key: string }[] = [];
  const orders = options.orders?.(stores.orders) ?? stores.orders;
  const layer = Layer.mergeAll(
    Layer.succeed(ProductOrderStoreTag, orders),
    Layer.succeed(CheckoutGroupStoreTag, stores.groups),
    Layer.succeed(AdjustMaxPercentTag, 15),
    Layer.succeed(BuyerNotifierTag, notifier),
    Layer.succeed(AccessLinkHours, 24),
    Layer.succeed(StorefrontUrl, 'http://shop.test'),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input, key) => {
        started.push({ recipe, input, key });
        return acceptedAnswer('f-1');
      }),
    ),
  );
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(
      Effect.result(effect.pipe(Effect.provide(layer))) as Effect.Effect<
        import('effect').Result.Result<A, E>
      >,
    );
  const ok = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const result = await run(effect);
    if (result._tag === 'Failure') throw new Error(JSON.stringify(result));
    return result.success;
  };
  await ok(
    stores.groups.open(
      Object.assign(new CheckoutGroup(), {
        id: 'g-1',
        cancelDigest: digestOf(NONCE),
        receiptEndsAt: new Date(
          options.receiptClosed === true
            ? '2000-01-01T00:00:00.000Z'
            : '2099-01-01T00:00:00.000Z',
        ),
        totals: [new GroupTotal(15000, 'GTQ'), new GroupTotal(100, 'USD')],
        contact:
          options.contact === false
            ? []
            : [
                checkoutContactOf({
                  name: 'Ana López',
                  phone: '+50255551234',
                  email: 'ana@correo.com',
                  destination: {
                    departamento: '01',
                    municipio: '0108',
                    addressLine: '5a avenida 12-34',
                  },
                }),
              ],
      }),
      undefined,
    ),
  );
  await ok(stores.orders.place(anOrder(), undefined));
  await ok(stores.orders.awaitPayment('ord-1', NOW, undefined));
  return { run, ok, started, stores, notifier };
};

const failureOf = (result: { _tag: string; failure?: unknown }) =>
  (result as { failure: { _tag: string } }).failure._tag;

const adjust = (quantity: number, itemIndex = 0) =>
  adjustLines({
    orderId: 'ord-1',
    scope: VENDOR,
    payload: { lines: [{ itemIndex, quantity }] },
    proposedBy: 'staff-1',
    now: NOW,
  });

describe('pricing an adjustment', () => {
  const items = anOrder().items;

  it('prices each moved line at its placed price, and totals the document', () => {
    const priced = priceAdjustment(
      items,
      [{ itemIndex: 0, quantity: 2370 }],
      15,
    );

    expect(priced).toMatchObject({ ok: true, totalAmount: 14480 });
    expect(priced.ok && priced.lines[0]).toMatchObject({
      itemIndex: 0,
      previousQuantity: 2500,
      quantity: 2370,
      lineTotal: 9480,
    });
  });

  it.each([
    ['an unknown line', [{ itemIndex: 7, quantity: 1 }], 'unknownLine'],
    [
      'a line named twice',
      [
        { itemIndex: 0, quantity: 2400 },
        { itemIndex: 0, quantity: 2400 },
      ],
      'repeated',
    ],
    [
      'a line drawn from a base',
      [{ itemIndex: 1, quantity: 1 }],
      'notAdjustable',
    ],
    ['a cut too short', [{ itemIndex: 0, quantity: 2100 }], 'outOfRange'],
    ['a cut too long', [{ itemIndex: 0, quantity: 2900 }], 'outOfRange'],
  ])('refuses %s', (_label, lines, kind) => {
    expect(priceAdjustment(items, lines, 15)).toMatchObject({
      ok: false,
      problem: { kind },
    });
  });

  it('refuses a presentation, a kit, or a line with no unit, and a total below one minor unit', () => {
    const base = { quantity: 10, amount: 1, lineTotal: 10 };
    const one = [{ itemIndex: 0, quantity: 10 }];

    expect(
      priceAdjustment(
        [{ ...base, saleUnit: 'M', stockOfferingId: 'b' }],
        one,
        15,
      ),
    ).toMatchObject({ problem: { kind: 'notAdjustable' } });
    expect(
      priceAdjustment(
        [{ ...base, saleUnit: 'UN', kitComponents: [] }],
        one,
        15,
      ),
    ).toMatchObject({ problem: { kind: 'notAdjustable' } });
    expect(priceAdjustment([base], one, 15)).toMatchObject({
      problem: { kind: 'notAdjustable' },
    });
    expect(
      priceAdjustment([{ ...base, saleUnit: 'M', pricePer: 1000 }], one, 15),
    ).toMatchObject({ problem: { kind: 'belowOneMinorUnit', itemIndex: 0 } });
  });

  it('keeps the smallest cut one unit of the scale', () => {
    const tiny = [
      { quantity: 1, amount: 100, lineTotal: 100, saleUnit: 'UN' as const },
    ];

    expect(
      priceAdjustment(tiny, [{ itemIndex: 0, quantity: 1 }], 15),
    ).toMatchObject({
      ok: true,
      totalAmount: 100,
    });
  });
});

describe('the adjust-lines verb', () => {
  it('derives its permission, and is legal only on a waiting order with nothing running', async () => {
    expect(ADJUST_LINES).toBe('order-management:product-order:adjust-lines');
    const run = (status: string, adjustmentStatus?: string) =>
      Effect.runPromise(
        Effect.result(
          AdjustLinesUC.run({ id: 'o', status, adjustmentStatus } as never),
        ),
      );

    expect((await run('awaiting-payment'))._tag).toBe('Success');
    expect((await run('awaiting-payment', 'rejected'))._tag).toBe('Success');
    expect(failureOf(await run('paid'))).toBe('OrderNotAwaitingPayment');
    expect(failureOf(await run('awaiting-payment', 'applied'))).toBe(
      'AdjustmentClosed',
    );
  });

  it('proposes an adjustment, mails the buyer, and replaces one nobody answered', async () => {
    const { ok, notifier } = await world();

    const first = await ok(adjust(2370));
    const second = await ok(adjust(2600));

    expect(first).toMatchObject({
      adjustmentStatus: 'proposed',
      adjustmentTotal: 14480,
      adjustmentProposedBy: 'staff-1',
    });
    expect(second.adjustmentTotal).toBe(15400);
    expect(notifier.sent.map(mail => mail.subject)).toEqual([
      'El vendedor ajustó tu pedido ABCD-EFGH',
      'El vendedor ajustó tu pedido ABCD-EFGH',
    ]);
    // Each carries a fresh link to the receipt, and only the latest opens it.
    const links = notifier.sent.map(
      mail =>
        /http:\/\/shop\.test\/es\/order\/access\?token=\S+/.exec(
          mail.text,
        )?.[0],
    );
    expect(links[0]).toBeDefined();
    expect(links[1]).not.toBe(links[0]);
    expect(second.adjustmentId).not.toBe(first.adjustmentId);
  });

  it('proposes all the same when there is nobody to mail, or the mail fails', async () => {
    const silent = await world({ contact: false });
    const failing = await world({ mailFails: true });
    const closed = await world({ receiptClosed: true });

    expect((await silent.ok(adjust(2400))).adjustmentStatus).toBe('proposed');
    expect((await failing.ok(adjust(2400))).adjustmentStatus).toBe('proposed');
    expect((await closed.ok(adjust(2400))).adjustmentStatus).toBe('proposed');
    expect(silent.notifier.sent).toEqual([]);
    // A receipt past its window has no link to send the buyer to.
    expect(closed.notifier.sent).toEqual([]);
  });

  it.each([
    ['an unknown line', 7, 1, 'InvalidBody'],
    ['a line drawn from a base', 1, 1, 'LineNotAdjustable'],
    ['a cut out of range', 0, 1000, 'AdjustmentOutOfRange'],
  ])('refuses %s', async (_label, itemIndex, quantity, tag) => {
    const { run } = await world();

    expect(failureOf(await run(adjust(quantity, itemIndex)))).toBe(tag);
  });

  it('refuses a line named twice, and one that would cost nothing', async () => {
    const { run, stores, ok } = await world();
    const twice = await run(
      adjustLines({
        orderId: 'ord-1',
        scope: VENDOR,
        payload: {
          lines: [
            { itemIndex: 0, quantity: 2400 },
            { itemIndex: 0, quantity: 2400 },
          ],
        },
        proposedBy: 'staff-1',
        now: NOW,
      }),
    );
    const order = (await ok(stores.orders.get('ord-1'))) as ProductOrder;
    const cheap = await run(
      adjust(2500).pipe(
        Effect.provideService(ProductOrderStoreTag, {
          ...stores.orders,
          get: () =>
            Effect.succeed(
              Object.assign(order, {
                items: [
                  Object.assign(order.items[0] as OrderItem, {
                    pricePer: 1000,
                    amount: 0,
                  }),
                ],
              }),
            ),
        }),
      ),
    );

    expect(failureOf(twice)).toBe('InvalidBody');
    expect(failureOf(cheap)).toBe('LineBelowOneMinorUnit');
  });

  it('answers a proposal that lost to another move as the order now stands', async () => {
    const { run } = await world({
      orders: real => ({
        ...real,
        proposeAdjustment: () => Effect.succeed(undefined),
      }),
    });

    expect(failureOf(await run(adjust(2400)))).toBe('AdjustmentClosed');
  });

  it('holds the payment back while the buyer has not answered', async () => {
    const { run, ok } = await world();
    await ok(adjust(2400));

    const confirmed = await run(
      confirmPayment({
        orderId: 'ord-1',
        scope: VENDOR,
        payload: { reference: 'AUTH-1' },
        confirmedBy: 'staff-1',
      }),
    );

    expect(failureOf(confirmed)).toBe('AdjustmentPending');
  });

  it('holds back a confirmation a proposal overtook between the read and the write', async () => {
    const { run } = await world({
      orders: real => ({
        ...real,
        confirmPayment: orderId =>
          Effect.flatMap(
            real.proposeAdjustment(orderId, {
              id: 'late',
              lines: [],
              totalAmount: 1,
              proposedBy: 'x',
              proposedAt: NOW,
            }),
            () => Effect.succeed(undefined),
          ),
      }),
    });
    const expired = await run(
      confirmPayment({
        orderId: 'ord-1',
        scope: VENDOR,
        payload: { reference: 'AUTH-1' },
        confirmedBy: 'staff-1',
      }),
    );

    expect(failureOf(expired)).toBe('AdjustmentPending');
  });
});

describe('the buyer’s answer', () => {
  it('starts the adjustment flow keyed on the adjustment, from the stored order', async () => {
    const { ok, started } = await world();
    const proposed = await ok(adjust(2370));

    await ok(
      acceptAdjustmentAsBuyer({
        orderId: 'ord-1',
        adjustmentId: String(proposed.adjustmentId),
        nonce: NONCE,
        capabilityDigest: 'cap',
      }),
    );

    expect(started[0]).toMatchObject({
      recipe: 'adjustment',
      key: `adjustment:${String(proposed.adjustmentId)}`,
      input: {
        orderId: 'ord-1',
        adjustmentId: proposed.adjustmentId,
        vendorId: 'v-1',
        taxRegime: 'general',
        linesRevision: 0,
        buyerId: 'buyer-1',
        capabilityDigest: 'cap',
        lines: [
          {
            itemIndex: 0,
            quantity: 2370,
            lineTotal: 9480,
            moved: { reference: 'g-1:cable', from: 2500, unit: 'M' },
          },
          { itemIndex: 1, quantity: 1, lineTotal: 5000 },
        ],
      },
    });
  });

  it('states an order with no buyer and no capability as it is', () => {
    const order = Object.assign(anOrder(), {
      buyerId: undefined,
      adjustmentId: 'adj-1',
    });

    expect(adjustmentInput(order)).not.toHaveProperty('buyerId');
    expect(adjustmentInput(order)).not.toHaveProperty('capabilityDigest');
  });

  it('refuses an answer without the capability, with nothing to answer, or to an adjustment the seller replaced', async () => {
    const { run, ok } = await world();
    const answer = (adjustmentId: string, nonce = NONCE, orderId = 'ord-1') =>
      ({ orderId, adjustmentId, nonce, now: NOW }) as const;
    const unknown = await run(
      acceptAdjustmentAsBuyer(answer('a', NONCE, 'nope')),
    );
    const forged = await run(acceptAdjustmentAsBuyer(answer('a', 'forged')));
    const nothing = await run(rejectAdjustmentAsBuyer(answer('a')));
    const seen = await ok(adjust(2400));
    const replaced = await ok(adjust(2450));
    const stale = await run(
      acceptAdjustmentAsBuyer(answer(String(seen.adjustmentId))),
    );
    await ok(rejectAdjustmentAsBuyer(answer(String(replaced.adjustmentId))));
    const twice = await run(
      rejectAdjustmentAsBuyer(answer(String(replaced.adjustmentId))),
    );

    expect(failureOf(unknown)).toBe('CancelNotAuthorized');
    expect(failureOf(forged)).toBe('CancelNotAuthorized');
    expect(failureOf(nothing)).toBe('NoAdjustmentProposed');
    expect(failureOf(stale)).toBe('NoAdjustmentProposed');
    expect(failureOf(twice)).toBe('NoAdjustmentProposed');
  });

  it('refuses a rejection that lost to the flow’s claim', async () => {
    const { run, ok } = await world({
      orders: real => ({
        ...real,
        moveAdjustment: () => Effect.succeed(undefined),
      }),
    });
    const proposed = await ok(adjust(2400));

    expect(
      failureOf(
        await run(
          rejectAdjustmentAsBuyer({
            orderId: 'ord-1',
            adjustmentId: String(proposed.adjustmentId),
            nonce: NONCE,
            now: NOW,
          }),
        ),
      ),
    ).toBe('NoAdjustmentProposed');
  });
});

describe('the adjustment flow’s steps', () => {
  it('claims, then applies the coordinator’s document; a compensation fails it once', async () => {
    const { ok, run } = await world();
    const proposed = await ok(adjust(2370));
    const adjustmentId = String(proposed.adjustmentId);
    const step = { orderId: 'ord-1', adjustmentId, now: NOW };

    const claimed = await ok(claimAdjustment(step));
    const unknown = await run(claimAdjustment({ ...step, adjustmentId: 'x' }));
    const applied = await ok(
      applyAdjustment({
        orderId: 'ord-1',
        application: {
          adjustmentId,
          linesRevision: 0,
          lines: [
            {
              itemIndex: 0,
              quantity: 2370,
              lineTotal: 9480,
              taxableBase: 8464,
              taxAmount: 1016,
              taxRate: 1200,
            },
          ],
          netAmount: 12928,
          taxAmount: 1552,
          totalAmount: 14480,
        },
      }),
    );
    const failed = await ok(failAdjustment(step));

    expect(claimed.adjustmentStatus).toBe('accepted');
    expect(failureOf(unknown)).toBe('NoAdjustmentProposed');
    expect(applied).toMatchObject({
      adjustmentStatus: 'applied',
      totalAmount: 14480,
      linesRevision: 1,
    });
    expect(failed).toBe(false);
  });

  it('marks a claimed adjustment failed, and refuses an application the order no longer takes', async () => {
    const { ok, run } = await world();
    const proposed = await ok(adjust(2400));
    const step = {
      orderId: 'ord-1',
      adjustmentId: String(proposed.adjustmentId),
      now: NOW,
    };
    await ok(claimAdjustment(step));
    const application = {
      adjustmentId: step.adjustmentId,
      linesRevision: 3,
      lines: [],
      netAmount: 0,
      taxAmount: 0,
      totalAmount: 0,
    };

    const stale = await run(applyAdjustment({ orderId: 'ord-1', application }));
    const missing = await run(
      applyAdjustment({ orderId: 'nope', application }),
    );
    const failed = await ok(failAdjustment(step));

    expect(failureOf(stale)).toBe('AdjustmentClosed');
    expect(failureOf(missing)).toBe('NotFound');
    expect(failed).toBe(true);
  });

  it('names the order’s standing when it holds no adjustment at all', async () => {
    const { run } = await world();

    const refused = await run(
      applyAdjustment({
        orderId: 'ord-1',
        application: {
          adjustmentId: 'x',
          linesRevision: 0,
          lines: [],
          netAmount: 0,
          taxAmount: 0,
          totalAmount: 0,
        },
      }),
    );

    expect(refused).toMatchObject({
      failure: { _tag: 'AdjustmentClosed', standing: 'awaiting-payment' },
    });
  });
});
