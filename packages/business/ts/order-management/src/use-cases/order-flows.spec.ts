import { IdempotencyKeyTag } from '@entifix/business';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import { ORDER_NUMBER } from '@r10c/business-ts-order-contracts';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../entities/checkout-group/index.js';
import { ProductOrder } from '../entities/product-order/index.js';
import { BuyerNotifierTag } from '../ports/buyer-notifier.js';
import { PaymentLinkProvidersTag } from '../ports/payment-link-providers.js';
import {
  CheckoutGroupStoreTag,
  ProductOrderStoreTag,
} from '../ports/product-order-store.js';
import { documentOrder } from '../testing/fiscal-facts.js';
import { makeInMemoryOrderStores } from '../testing/in-memory-product-order-store.js';
import { makeRecordingBuyerNotifier } from '../testing/recording-buyer-notifier.js';
import {
  AccessLinkHours,
  AccessLinkIntervalSeconds,
  digestOf,
  StorefrontUrl,
} from '../values/cancel-capability.js';
import { OrderItem } from '../values/order-item.js';
import type { OrderScope } from '../values/order-scope.js';
import {
  awaitPayment,
  buyerReceipt,
  CANCELLATION_RECIPE,
  cancellationInput,
  cancelOrderAsBuyer,
  cancelOrderAsStaff,
  confirmPayment,
  expireOverduePayments,
  fiscalFactsProblem,
  foreignLinesProblem,
  issueAccessLink,
  lineTotalsProblem,
  moveOrder,
  openGroup,
  openReceiptAccess,
  placeOrder,
  redeemAccess,
  sendAccessLink,
  sendReceiptMail,
  setPaymentLink,
} from './order-flows.js';

const GROUP = '7b6f2b0e-6a0c-4b8e-9d55-0f0e6a3a1c11';
const NONCE = 'the-nonce';

const anOrder = (vendorId = 'v-1', groupId = GROUP) =>
  documentOrder(
    Object.assign(new ProductOrder('buyer-1'), {
      vendorId,
      groupId,
      paymentMethod: 'card',
      items: [new OrderItem('o-1', 'Lámpara Aurora', 2, 10, 'GTQ')],
    }),
  );

const aGroup = (extra: Partial<CheckoutGroup> = {}) =>
  Object.assign(new CheckoutGroup(), {
    id: GROUP,
    buyerId: 'buyer-1',
    ...extra,
  });

type R = ProductOrderStoreTag | CheckoutGroupStoreTag | FlowStarterTag;

/** The in-memory stores, and a record of every flow started on their behalf. */
const world = () => {
  const stores = makeInMemoryOrderStores();
  const started: Array<{ recipe: string; input: unknown; key: string }> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(ProductOrderStoreTag, stores.orders),
    Layer.succeed(CheckoutGroupStoreTag, stores.groups),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input, key) => {
        started.push({ recipe, input, key });
        return acceptedAnswer(`flow-${String(started.length)}`);
      }),
    ),
  );
  const run = <A, E>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  const refusal = <A, E>(effect: Effect.Effect<A, E, R>) =>
    run(Effect.flip(effect)) as Promise<{ code: string }>;
  /** A group with the buyer's capability, and one placed order in it. */
  const placed = async (
    status: ProductOrder['status'] = 'paid',
    windows = { cancelWindowSeconds: 600, receiptDays: 30 },
  ) => {
    await run(
      openGroup({
        group: aGroup({ cancelDigest: digestOf(NONCE) }),
        commandId: undefined,
        ...windows,
      }),
    );
    const { order } = await run(
      placeOrder({ order: anOrder(), rawLines: [], commandId: undefined }),
    );
    if (status === 'paid') {
      await run(
        stores.orders.markPaid(
          { consumer: 'c', eventId: 'e' },
          String(order.id),
          '2026-10-26T10:00:00.000Z',
        ),
      );
    } else if (status !== 'pending') {
      await run(stores.orders.move(String(order.id), 'confirm', undefined));
    }
    return String(order.id);
  };
  return { run, refusal, started, stores, placed };
};

const operator: OrderScope = { kind: 'unscoped' };
const vendor = (organizationId: string): OrderScope => ({
  kind: 'vendor',
  organizationId,
});

describe('openGroup', () => {
  it('opens under the flow’s id, stamping the time and a window only with a digest', async () => {
    const { run } = world();

    const online = await run(
      openGroup({
        group: aGroup({ cancelDigest: 'digest', orderIds: ['stale'] }),
        commandId: 'g-1',
        cancelWindowSeconds: 60,
        receiptDays: 30,
      }),
    );
    const counter = await run(
      openGroup({
        group: aGroup({ id: crypto.randomUUID() }),
        commandId: undefined,
        cancelWindowSeconds: 60,
        receiptDays: 30,
      }),
    );

    expect(online.group.id).toBe(GROUP);
    expect(online.group.orderIds).toEqual([]);
    expect(
      (online.group.cancelWindowEndsAt as Date).getTime() -
        (online.group.placedAt as Date).getTime(),
    ).toBe(60_000);
    expect(counter.group.cancelWindowEndsAt).toBeUndefined();
    // The receipt outlives the cancel window by `receiptDays` (ADR 0076 §6),
    // and opens only where the cancel does: a counter sale has no buyer.
    expect(
      (online.group.receiptEndsAt as Date).getTime() -
        (online.group.placedAt as Date).getTime(),
    ).toBe(30 * 24 * 60 * 60 * 1000);
    expect(counter.group.receiptEndsAt).toBeUndefined();
  });

  it('stores a storefront buyer’s contact as one checked row, and none at a counter', async () => {
    const { run } = world();

    const online = await run(
      openGroup({
        group: aGroup(),
        contact: {
          name: ' Ana López ',
          phone: '5555-1234',
          email: 'Ana@Correo.com',
          destination: {
            departamento: '01',
            municipio: '0108',
            zona: 4,
            addressLine: '5a avenida 12-34',
          },
        },
        commandId: undefined,
        cancelWindowSeconds: 60,
        receiptDays: 30,
      }),
    );
    const counter = await run(
      openGroup({
        group: aGroup({ id: crypto.randomUUID() }),
        commandId: undefined,
        cancelWindowSeconds: 60,
        receiptDays: 30,
      }),
    );

    expect(online.group.contact).toHaveLength(1);
    expect(online.group.contact[0]).toMatchObject({
      name: 'Ana López',
      phone: '+50255551234',
      email: 'ana@correo.com',
      departamento: '01',
      municipio: '0108',
      zona: 4,
      addressLine: '5a avenida 12-34',
      reference: undefined,
    });
    expect(counter.group.contact).toEqual([]);
  });

  it('refuses a contact it cannot deliver to, pointing at each field', async () => {
    const { run } = world();

    const failure = await run(
      Effect.flip(
        openGroup({
          group: aGroup(),
          contact: { name: 'Ana', phone: '123', email: 'ana@correo.com' },
          commandId: undefined,
          cancelWindowSeconds: 60,
          receiptDays: 30,
        }),
      ),
    );

    expect(failure).toMatchObject({ code: 'invalid' });
    expect(
      (failure as unknown as { errors: { pointer: string }[] }).errors.map(
        error => error.pointer,
      ),
    ).toEqual([
      '/contact/phone',
      '/contact/destination/departamento',
      '/contact/destination/municipio',
      '/contact/destination/addressLine',
    ]);
  });

  it('refuses a group whose id is not a flow’s', async () => {
    const { refusal } = world();

    expect(
      (
        await refusal(
          openGroup({
            group: aGroup({ id: 'not-a-uuid' }),
            commandId: undefined,
            cancelWindowSeconds: 60,
            receiptDays: 30,
          }),
        )
      ).code,
    ).toBe('invalidBody');
  });
});

describe('foreignLinesProblem', () => {
  it('passes lines that name no vendor or this one, and refuses one naming another', () => {
    expect(foreignLinesProblem('v-1', [{}, null, { vendorId: 'v-1' }])).toBe(
      undefined,
    );
    expect(foreignLinesProblem('v-1', [{ vendorId: 'v-2' }])).toBe(
      'every line of an order must be its own vendor’s',
    );
  });
});

describe('placeOrder', () => {
  it('stamps the id, the status and the placing time, and joins its group', async () => {
    const { run, stores } = world();
    await run(
      openGroup({
        group: aGroup(),
        commandId: undefined,
        cancelWindowSeconds: 1,
        receiptDays: 30,
      }),
    );

    const { order } = await run(
      placeOrder({
        order: Object.assign(anOrder(), { id: 'ignored', status: 'paid' }),
        rawLines: [{ vendorId: 'v-1' }],
        commandId: 'c-1',
      }),
    );

    expect(order.id).not.toBe('ignored');
    expect(order.status).toBe('pending');
    expect(order.placedAt).toBeInstanceOf(Date);
    expect((await run(stores.groups.get(GROUP)))?.orderIds).toEqual([order.id]);
  });

  it('refuses no items, no vendor or group, and a two-vendor write', async () => {
    const { refusal } = world();
    const place = (order: ProductOrder, rawLines: unknown[] = []) =>
      refusal(placeOrder({ order, rawLines, commandId: undefined }));

    const empty = await place(Object.assign(anOrder(), { items: [] }));
    const vendorless = await place(anOrder(''));
    const groupless = await place(anOrder('v-1', ''));
    const twoVendors = await place(anOrder(), [
      { vendorId: 'v-1' },
      { vendorId: 'v-2' },
    ]);
    const nowhere = await place(anOrder('v-1', 'never-opened'));
    const undocumented = await place(
      Object.assign(anOrder(), { sellerTaxId: '' }),
    );
    const unitless = anOrder();
    (unitless.items[0] as OrderItem).saleUnit = undefined;
    const unmeasured = await place(unitless);

    expect(
      [empty, vendorless, groupless, twoVendors, undocumented, unmeasured].map(
        r => r.code,
      ),
    ).toEqual([
      'invalidBody',
      'invalidBody',
      'invalidBody',
      'invalidBody',
      'invalidBody',
      'invalidBody',
    ]);
    expect(nowhere.code).toBe('notFound');
  });
});

describe('moveOrder', () => {
  it('makes a legal move, and names the order and where it stood otherwise', async () => {
    const { run, refusal, placed } = world();
    const orderId = await placed('pending');

    const confirmed = await run(
      moveOrder({ orderId, transition: 'confirm', commandId: undefined }),
    );
    const late = await refusal(
      moveOrder({
        orderId,
        transition: 'close-fulfilled',
        commandId: undefined,
      }),
    );
    const missing = await refusal(
      moveOrder({
        orderId: 'nope',
        transition: 'confirm',
        commandId: undefined,
      }),
    );

    expect(confirmed.status).toBe('confirmed');
    expect(late).toMatchObject({
      code: 'orderNotTransitionable',
      standing: 'confirmed',
      transition: 'close-fulfilled',
    });
    expect(missing.code).toBe('notFound');
  });
});

describe('lineTotalsProblem', () => {
  const measured = () =>
    Object.assign(new OrderItem('o-1', 'Cable', 3500, 4500, 'GTQ'), {
      saleUnit: 'M' as const,
      pricePer: 1 as const,
      lineTotal: 15_750,
    });
  const orderOf = (line: OrderItem) =>
    Object.assign(new ProductOrder('buyer-1'), { items: [line] });

  it('accepts a line whose total is its own terms’ (3.5 m at Q45.00)', () => {
    expect(lineTotalsProblem(orderOf(measured()))).toBeUndefined();
  });

  it.each([
    ['names no unit', { saleUnit: undefined }],
    ['names no price basis', { pricePer: undefined }],
    ['adds up to something else', { lineTotal: 15_750_000 }],
    ['sells nothing', { quantity: 0, lineTotal: 0 }],
  ])('refuses a line that %s', (_, change) => {
    expect(lineTotalsProblem(orderOf(Object.assign(measured(), change)))).toBe(
      'every line states its unit, its price basis and the total they make',
    );
  });
});

describe('cancellationInput', () => {
  it('states the order, its vendor and tender, each line to put back, and whether it shipped', () => {
    const order = Object.assign(anOrder('v-9'), { id: 'o-1' });

    expect(cancellationInput(order, 'cap')).toEqual({
      orderId: 'o-1',
      vendorId: 'v-9',
      paymentMethod: 'card',
      lines: [{ offeringId: 'o-1', unit: 'UN', quantity: 2 }],
      shipped: true,
      buyerId: 'buyer-1',
      capabilityDigest: 'cap',
    });
  });

  it('puts back on its base what a presentation’s line took', () => {
    const roll = Object.assign(
      new OrderItem('roll', 'Rollo 100 m', 2, 10, 'GTQ'),
      {
        saleUnit: 'UN' as const,
        stockOfferingId: 'cable',
        stockUnit: 'M' as const,
        stockQuantity: 200_000,
      },
    );
    const order = Object.assign(anOrder(), { id: 'o-1', items: [roll] });

    expect(cancellationInput(order).lines).toEqual([
      {
        offeringId: 'roll',
        unit: 'UN',
        quantity: 2,
        stockOfferingId: 'cable',
        stockUnit: 'M',
        stockQuantity: 200_000,
      },
    ]);
  });

  it('puts back each component a kit’s line took', () => {
    const kit = Object.assign(new OrderItem('kit', 'Kit', 2, 10, 'GTQ'), {
      saleUnit: 'UN' as const,
      kitComponents: [
        {
          offeringId: 'case',
          quantity: 1,
          stockOfferingId: 'case',
          stockUnit: 'UN' as const,
          stockQuantity: 2,
        },
      ],
    });
    const order = Object.assign(anOrder(), { id: 'o-1', items: [kit] });

    expect(cancellationInput(order).lines).toEqual([
      {
        offeringId: 'kit',
        unit: 'UN',
        quantity: 2,
        kitComponents: [
          {
            offeringId: 'case',
            quantity: 1,
            stockOfferingId: 'case',
            stockUnit: 'UN',
            stockQuantity: 2,
          },
        ],
      },
    ]);
  });

  it('ships nothing handed over at a counter, and names no buyer a walk-in lacks', () => {
    const order = Object.assign(new ProductOrder(), {
      id: 'o-2',
      vendorId: 'v-9',
      paymentMethod: 'cash',
      channel: { id: 'c-1', name: 'Till', type: 'counter' },
      items: [new OrderItem('o-1', 'Lámpara Aurora', 1, 10, 'GTQ')],
    });

    expect(cancellationInput(order)).toMatchObject({ shipped: false });
    expect(cancellationInput(order)).not.toHaveProperty('buyerId');
    expect(cancellationInput(order)).not.toHaveProperty('capabilityDigest');
  });
});

describe('cancelOrderAsStaff', () => {
  it('lets an operator and the order’s own vendor cancel, starting the flow', async () => {
    const { run, started, placed } = world();
    const orderId = await placed();

    await run(cancelOrderAsStaff({ orderId, scope: vendor('v-1') }));
    await run(cancelOrderAsStaff({ orderId, scope: operator }));

    expect(started.map(entry => entry.recipe)).toEqual([
      CANCELLATION_RECIPE,
      CANCELLATION_RECIPE,
    ]);
    // Never keyed on the order alone: a cancellation that failed can be
    // asked for again.
    expect(new Set(started.map(entry => entry.key)).size).toBe(2);
  });

  it('answers another vendor, a buyer and an absent order alike: not found', async () => {
    const { refusal, placed } = world();
    const orderId = await placed();

    const other = await refusal(
      cancelOrderAsStaff({ orderId, scope: vendor('v-2') }),
    );
    const buyer = await refusal(
      cancelOrderAsStaff({ orderId, scope: { kind: 'buyer', partyId: 'p' } }),
    );
    const nobody = await refusal(
      cancelOrderAsStaff({ orderId, scope: { kind: 'nothing' } }),
    );
    const absent = await refusal(
      cancelOrderAsStaff({ orderId: 'nope', scope: operator }),
    );

    expect([other, buyer, nobody, absent].map(r => r.code)).toEqual([
      'notFound',
      'notFound',
      'notFound',
      'notFound',
    ]);
  });

  it('answers the flow to follow, keyed on the request’s own key when it sent one', async () => {
    const { run, started, placed } = world();
    const orderId = await placed();

    const accepted = await run(
      Effect.provideService(
        cancelOrderAsStaff({ orderId, scope: operator }),
        IdempotencyKeyTag,
        'request-1',
      ),
    );

    expect(accepted.flowId).toBe('flow-1');
    expect(started[0]?.key).toBe(`cancellation:${orderId}:request-1`);
  });

  it('refuses an order no longer cancellable before starting anything', async () => {
    const { refusal, started, placed } = world();
    const orderId = await placed('pending');

    expect(
      (await refusal(cancelOrderAsStaff({ orderId, scope: operator }))).code,
    ).toBe('orderNotCancellable');
    expect(started).toEqual([]);
  });
});

describe('cancelOrderAsBuyer', () => {
  it('cancels one vendor order with the group’s capability, and no session', async () => {
    const { run, started, placed } = world();
    const orderId = await placed('confirmed');

    const answer = await run(
      cancelOrderAsBuyer({ orderId, nonce: NONCE, capabilityDigest: 'cap' }),
    );

    expect(answer._tag).toBe('started');
    expect(started).toHaveLength(1);
    expect(started[0]?.input).toMatchObject({ capabilityDigest: 'cap' });
  });

  it('withdraws an order waiting for its payment link, with no flow', async () => {
    const { run, started, placed, stores } = world();
    const orderId = await placed('pending');
    await run(
      stores.orders.awaitPayment(
        orderId,
        new Date(Date.now() + 60_000),
        undefined,
      ),
    );

    const answer = await run(cancelOrderAsBuyer({ orderId, nonce: NONCE }));

    expect(answer).toMatchObject({
      _tag: 'withdrawn',
      order: { status: 'cancelled', cancelCause: 'buyer' },
    });
    expect(started).toEqual([]);
  });

  it('answers a withdrawal that lost to a confirmation as the paid order it now is', async () => {
    const { run, started, placed, stores } = world();
    const orderId = await placed('pending');
    await run(
      stores.orders.awaitPayment(
        orderId,
        new Date(Date.now() + 60_000),
        undefined,
      ),
    );
    const losing = {
      ...stores.orders,
      endAwaitingPayment: () => {
        // The seller's confirmation lands between the read and the write.
        void Effect.runSync(
          stores.orders.confirmPayment(orderId, {
            reference: 'A-1',
            confirmedBy: 'staff',
            confirmedAt: new Date(),
          }),
        );
        return Effect.succeed(undefined);
      },
    };

    const answer = await run(
      cancelOrderAsBuyer({ orderId, nonce: NONCE }).pipe(
        Effect.provideService(ProductOrderStoreTag, losing),
      ),
    );

    expect(answer._tag).toBe('started');
    expect(started).toHaveLength(1);
  });

  it('answers every capability failure alike', async () => {
    const { refusal, placed } = world();
    const orderId = await placed();

    const wrong = await refusal(
      cancelOrderAsBuyer({ orderId, nonce: 'guess' }),
    );
    const absent = await refusal(
      cancelOrderAsBuyer({ orderId: 'nope', nonce: NONCE }),
    );

    expect([wrong.code, absent.code]).toEqual([
      'cancelNotAuthorized',
      'cancelNotAuthorized',
    ]);
  });

  it('asks a buyer to wait out a payment, and refuses an order past cancelling', async () => {
    const pending = world();
    const dispatched = world();
    const pendingId = await pending.placed('pending');
    const dispatchedId = await dispatched.placed('confirmed');
    await dispatched.run(
      dispatched.stores.orders.move(dispatchedId, 'mark-dispatched', undefined),
    );

    expect(
      (
        await pending.refusal(
          cancelOrderAsBuyer({ orderId: pendingId, nonce: NONCE }),
        )
      ).code,
    ).toBe('paymentPending');
    expect(
      (
        await dispatched.refusal(
          cancelOrderAsBuyer({ orderId: dispatchedId, nonce: NONCE }),
        )
      ).code,
    ).toBe('orderNotCancellable');
  });
});

describe('buyerReceipt', () => {
  it('reads the group and its vendor orders back by the capability', async () => {
    const { run, refusal, placed } = world();
    const orderId = await placed();

    const receipt = await run(buyerReceipt({ groupId: GROUP, nonce: NONCE }));
    const guessed = await refusal(buyerReceipt({ groupId: GROUP, nonce: 'x' }));
    const unknown = await refusal(
      buyerReceipt({ groupId: crypto.randomUUID(), nonce: NONCE }),
    );

    expect(receipt.group.id).toBe(GROUP);
    expect(receipt.orders.map(order => order.id)).toEqual([orderId]);
    expect([guessed.code, unknown.code]).toEqual([
      'cancelNotAuthorized',
      'cancelNotAuthorized',
    ]);
  });
});

describe('the receipt outlives the cancel window', () => {
  it('reads past the cancel window, but no longer cancels', async () => {
    const { run, refusal, started, placed } = world();
    // A window of nought seconds has closed by the time anyone asks.
    const orderId = await placed('confirmed', {
      cancelWindowSeconds: 0,
      receiptDays: 30,
    });

    const receipt = await run(buyerReceipt({ groupId: GROUP, nonce: NONCE }));
    const cancel = await refusal(cancelOrderAsBuyer({ orderId, nonce: NONCE }));

    expect(receipt.group.id).toBe(GROUP);
    expect(cancel.code).toBe('cancelNotAuthorized');
    expect(started).toEqual([]);
  });

  it('does neither once the receipt window has ended too', async () => {
    const { refusal, started, placed } = world();
    const orderId = await placed('confirmed', {
      cancelWindowSeconds: 0,
      receiptDays: 0,
    });

    const read = await refusal(buyerReceipt({ groupId: GROUP, nonce: NONCE }));
    const cancel = await refusal(cancelOrderAsBuyer({ orderId, nonce: NONCE }));

    expect([read.code, cancel.code]).toEqual([
      'cancelNotAuthorized',
      'cancelNotAuthorized',
    ]);
    expect(started).toEqual([]);
  });
});

describe('an order number', () => {
  it('is drawn for a group and an order, and opens neither a receipt nor a cancel', async () => {
    const { run, refusal, placed, stores } = world();
    const orderId = await placed('confirmed');
    const group = await run(stores.groups.get(GROUP));
    const order = await run(stores.orders.get(orderId));

    expect(group?.number).toMatch(ORDER_NUMBER);
    expect(order?.number).toMatch(ORDER_NUMBER);
    expect(order?.number).not.toBe(group?.number);
    const byGroupNumber = await refusal(
      buyerReceipt({ groupId: String(group?.number), nonce: NONCE }),
    );
    const byOrderNumber = await refusal(
      cancelOrderAsBuyer({ orderId: String(order?.number), nonce: NONCE }),
    );
    expect([byGroupNumber.code, byOrderNumber.code]).toEqual([
      'cancelNotAuthorized',
      'cancelNotAuthorized',
    ]);
  });
});

describe('the buyer’s way back: an access link', () => {
  const issue = (groupId: string, notSentSince?: Date) =>
    issueAccessLink({
      groupId,
      ...(notSentSince === undefined ? {} : { notSentSince }),
    }).pipe(Effect.provideService(AccessLinkHours, 24));
  const NEW = digestOf('the-new-nonce');

  it('stores only the digest of a fresh token, valid for the configured hours', async () => {
    const { run, placed } = world();
    await placed();
    const before = Date.now();

    const issued = await run(issue(GROUP));

    expect(issued?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued?.group.accessDigest).toBe(digestOf(String(issued?.token)));
    const lifetime = (issued?.group.accessExpiresAt?.getTime() ?? 0) - before;
    expect(lifetime).toBeGreaterThanOrEqual(24 * 3600 * 1000);
    expect(lifetime).toBeLessThan(24 * 3600 * 1000 + 5000);
  });

  it('issues nothing for an unknown group, or inside the interval', async () => {
    const { run, placed } = world();
    await placed();
    await run(issue(GROUP));

    expect(await run(issue(crypto.randomUUID()))).toBeUndefined();
    expect(
      await run(issue(GROUP, new Date(Date.now() - 300_000))),
    ).toBeUndefined();
  });

  it('redeems a token once into the new capability, and the old nonce stops reading', async () => {
    const { run, refusal, placed } = world();
    await placed();
    const issued = await run(issue(GROUP));

    const redeemed = await run(
      redeemAccess({ token: issued?.token, capabilityDigest: NEW }),
    );
    const again = await refusal(
      redeemAccess({ token: issued?.token, capabilityDigest: NEW }),
    );
    const old = await refusal(buyerReceipt({ groupId: GROUP, nonce: NONCE }));
    const fresh = await run(
      buyerReceipt({ groupId: GROUP, nonce: 'the-new-nonce' }),
    );

    expect(redeemed).toEqual({ id: GROUP });
    expect(again.code).toBe('cancelNotAuthorized');
    expect(old.code).toBe('cancelNotAuthorized');
    expect(fresh.group.id).toBe(GROUP);
  });

  it('mints nothing for a receipt whose window is over', async () => {
    const { run, placed } = world();
    await placed('paid', { cancelWindowSeconds: 600, receiptDays: 0 });

    expect(await run(issue(GROUP))).toBeUndefined();
  });

  it('refuses a missing token, a wrong one, or a digest that is not one', async () => {
    const { run, refusal, placed } = world();
    await placed();
    const issued = await run(issue(GROUP));

    const refusals = await Promise.all([
      refusal(redeemAccess({ token: undefined, capabilityDigest: NEW })),
      refusal(redeemAccess({ token: '', capabilityDigest: NEW })),
      refusal(redeemAccess({ token: 'guess', capabilityDigest: NEW })),
      refusal(
        redeemAccess({ token: issued?.token, capabilityDigest: 'not-hex' }),
      ),
    ]);

    expect(refusals.map(answer => answer.code)).toEqual(
      Array(4).fill('cancelNotAuthorized'),
    );
  });
});

describe('Mi cuenta opening a receipt (#826)', () => {
  const open = (groupId: string, party: { id?: string } = { id: 'buyer-1' }) =>
    openReceiptAccess({ groupId, partyId: party.id }).pipe(
      Effect.provideService(AccessLinkHours, 24),
    );

  it('hands the buyer who placed it a token that redeems into the receipt', async () => {
    const { run, placed, stores } = world();
    await placed();

    const { token } = await run(open(GROUP));
    const redeemed = await run(
      redeemAccess({ token, capabilityDigest: digestOf('mine') }),
    );
    const receipt = await run(buyerReceipt({ groupId: GROUP, nonce: 'mine' }));

    expect(redeemed).toEqual({ id: GROUP });
    expect(receipt.group.id).toBe(GROUP);
    // Handed out, not mailed: find-my-order's interval is untouched.
    expect((await run(stores.groups.get(GROUP)))?.accessSentAt).toBeUndefined();
  });

  it('answers a group removed under it as one that is not there', async () => {
    const { refusal, placed, stores } = world();
    await placed();
    const vanishing = Object.assign(stores.groups, {
      issueAccess: () => Effect.succeed(undefined),
    });

    expect(vanishing.issueAccess).toBeDefined();
    expect((await refusal(open(GROUP))).code).toBe('notFound');
  });

  it('answers a group another party placed as one that is not there', async () => {
    const { refusal, placed } = world();
    await placed();

    const foreign = await refusal(open(GROUP, { id: 'buyer-2' }));
    const absent = await refusal(open(crypto.randomUUID()));
    const partyless = await refusal(open(GROUP, {}));

    expect([foreign.code, absent.code, partyless.code]).toEqual(
      Array(3).fill('notFound'),
    );
  });

  it('says plainly that a receipt past its window, or a sale with none, is closed', async () => {
    const { run, refusal, placed } = world();
    await placed('paid', { cancelWindowSeconds: 600, receiptDays: 0 });
    const counter = crypto.randomUUID();
    await run(
      openGroup({
        group: aGroup({ id: counter }),
        commandId: undefined,
        cancelWindowSeconds: 600,
        receiptDays: 30,
      }),
    );

    const ended = await refusal(open(GROUP));
    const none = await refusal(open(counter));

    expect([ended.code, none.code]).toEqual(['receiptClosed', 'receiptClosed']);
  });
});

describe('the buyer’s mail', () => {
  const CONTACT = {
    name: 'Ana López',
    phone: '5555-1234',
    email: 'Ana@Correo.com',
    destination: {
      departamento: '01',
      municipio: '0108',
      addressLine: '5a avenida 12-34',
    },
  };
  const mailing = () => {
    const notifier = makeRecordingBuyerNotifier();
    const provide = <A, E, R0>(effect: Effect.Effect<A, E, R0>) =>
      effect.pipe(
        Effect.provideService(BuyerNotifierTag, notifier),
        Effect.provideService(AccessLinkHours, 24),
        Effect.provideService(AccessLinkIntervalSeconds, 300),
        Effect.provideService(StorefrontUrl, 'http://shop.test'),
      );
    return { notifier, provide };
  };
  /** A storefront group, with its contact, and one order in it. */
  const storefront = async (
    w: ReturnType<typeof world>,
    locale = 'es',
    receiptDays = 30,
  ) => {
    await w.run(
      openGroup({
        group: aGroup({ cancelDigest: digestOf(NONCE), locale }),
        contact: CONTACT,
        commandId: undefined,
        cancelWindowSeconds: 600,
        receiptDays,
      }),
    );
    const placed = await w.run(
      placeOrder({ order: anOrder(), rawLines: [], commandId: undefined }),
    );
    return placed.order;
  };
  const tokenIn = (text: string) =>
    decodeURIComponent(/token=([^\s"]+)/.exec(text)?.[1] ?? '');

  it('mails the receipt with a link only the stored digest opens, and answers no token', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    await storefront(w);

    const answer = await w.run(provide(sendReceiptMail({ groupId: GROUP })));

    expect(answer).toEqual({ id: GROUP, outcome: 'sent' });
    expect(notifier.sent).toHaveLength(1);
    const [mail] = notifier.sent;
    expect(mail?.to).toBe('ana@correo.com');
    expect(mail?.text).toContain('http://shop.test/es/order/access?token=');
    const group = await w.run(
      Effect.flatMap(CheckoutGroupStoreTag, groups => groups.get(GROUP)),
    );
    expect(group?.accessDigest).toBe(digestOf(tokenIn(String(mail?.text))));
    expect(JSON.stringify(answer)).not.toContain(tokenIn(String(mail?.text)));
  });

  it('writes the link in the buyer’s locale', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    await storefront(w, 'en');

    await w.run(provide(sendReceiptMail({ groupId: GROUP })));

    expect(notifier.sent[0]?.text).toContain('http://shop.test/en/order/');
  });

  it('sends nothing for a group with no contact, and refuses an unknown one', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    await w.run(
      openGroup({
        group: aGroup(),
        commandId: undefined,
        cancelWindowSeconds: 600,
        receiptDays: 30,
      }),
    );

    const counter = await w.run(provide(sendReceiptMail({ groupId: GROUP })));
    const unknown = await w.refusal(
      provide(sendReceiptMail({ groupId: crypto.randomUUID() })),
    );

    expect(counter).toEqual({ id: GROUP, outcome: 'no-contact' });
    expect(unknown.code).toBe('notFound');
    expect(notifier.sent).toEqual([]);
  });

  it('mails nothing for a receipt past its window, by either way back', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    const order = await storefront(w, 'es', 0);

    const receipt = await w.run(provide(sendReceiptMail({ groupId: GROUP })));
    const lookup = await w.run(
      provide(
        sendAccessLink({ number: order.number, email: 'ana@correo.com' }),
      ),
    );

    expect(receipt).toEqual({ id: GROUP, outcome: 'receipt-closed' });
    expect(lookup).toEqual({ accepted: true });
    expect(notifier.sent).toEqual([]);
  });

  it('fails a send the mail server did not take, so the step retries', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    await storefront(w);
    notifier.failNext = 1;

    const failed = await w.refusal(
      provide(sendReceiptMail({ groupId: GROUP })),
    );

    expect(failed.code).toBe('unavailable');
  });

  it('mails a lookup’s link to the email on file, once per interval, by either number', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    const order = await storefront(w);

    const first = await w.run(
      provide(
        sendAccessLink({ number: order.number, email: ' ANA@correo.com ' }),
      ),
    );
    const again = await w.run(
      provide(
        sendAccessLink({ number: order.number, email: 'ana@correo.com' }),
      ),
    );

    expect(first).toEqual({ accepted: true });
    expect(again).toEqual({ accepted: true });
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]?.to).toBe('ana@correo.com');
    expect(notifier.sent[0]?.subject).toContain('Tu enlace');
  });

  it('answers a mismatch, an unknown or malformed number and a failed send alike', async () => {
    const w = world();
    const { notifier, provide } = mailing();
    await storefront(w);
    const group = await w.run(
      Effect.flatMap(CheckoutGroupStoreTag, groups => groups.get(GROUP)),
    );
    notifier.failNext = 1;

    const answers = await Promise.all(
      [
        { number: group?.number, email: 'someone@else.com' },
        { number: 'ZZZZ-ZZZZ', email: 'ana@correo.com' },
        { number: 'nonsense', email: 'ana@correo.com' },
        { number: 7, email: 'ana@correo.com' },
        { number: group?.number, email: 7 },
        { number: group?.number, email: 'ana@correo.com' },
      ].map(input => w.run(provide(sendAccessLink(input)))),
    );

    expect(answers).toEqual(Array(6).fill({ accepted: true }));
    expect(notifier.sent).toEqual([]);
  });
});

describe('fiscalFactsProblem', () => {
  it('passes an order the coordinator documented', () => {
    expect(fiscalFactsProblem(anOrder())).toBeUndefined();
  });

  it('refuses an order with no seller, no buyer, or sums that disagree', () => {
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { sellerTaxId: '' })),
    ).toContain('seller');
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { sellerLegalName: '' })),
    ).toContain('seller');
    expect(
      fiscalFactsProblem(
        Object.assign(anOrder(), { sellerEstablishmentCode: '' }),
      ),
    ).toContain('seller');
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { buyerTaxId: '' })),
    ).toContain('buyer');
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { totalAmount: 1 })),
    ).toContain('add up');
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { taxAmount: 1 })),
    ).toContain('add up');
    expect(
      fiscalFactsProblem(Object.assign(anOrder(), { netAmount: 1 })),
    ).toContain('add up');
  });
});

describe('the payment-link moves', () => {
  const PROVIDERS = [
    { key: 'other', name: 'Other', hosts: [] },
    { key: 'acq', name: 'Acquirer', hosts: ['pay.acq.example'] },
  ];
  const waiting = async () => {
    const w = world();
    const orderId = await w.placed('pending');
    await w.run(
      awaitPayment({ orderId, paymentWindowMs: 60_000, commandId: 'a-1' }),
    );
    return { ...w, orderId };
  };
  const withProviders = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, PaymentLinkProvidersTag, PROVIDERS);

  it('waits for the payment until the window the coordinator stated', async () => {
    const before = Date.now();
    const { run, orderId, stores } = await waiting();

    const order = await run(stores.orders.get(orderId));

    expect(order?.status).toBe('awaiting-payment');
    expect((order?.paymentDueAt as Date).getTime()).toBeGreaterThanOrEqual(
      before + 60_000,
    );
  });

  it('refuses a window that is not a positive whole number, an unknown order and one already moved', async () => {
    const { refusal, orderId } = await waiting();

    expect(
      await refusal(
        awaitPayment({ orderId, paymentWindowMs: 0, commandId: undefined }),
      ),
    ).toMatchObject({ code: 'invalidBody' });
    expect(
      await refusal(
        awaitPayment({
          orderId: 'nope',
          paymentWindowMs: 1,
          commandId: undefined,
        }),
      ),
    ).toMatchObject({ code: 'notFound' });
    expect(
      await refusal(
        awaitPayment({ orderId, paymentWindowMs: 1, commandId: undefined }),
      ),
    ).toMatchObject({ code: 'orderNotTransitionable' });
  });

  it('confirms a waiting order for its vendor, recording who and the number', async () => {
    const { run, refusal, orderId } = await waiting();

    const blank = await refusal(
      confirmPayment({
        orderId,
        scope: vendor('v-1'),
        payload: { reference: '  ' },
        confirmedBy: 'staff-1',
      }),
    );
    const paid = await run(
      confirmPayment({
        orderId,
        scope: vendor('v-1'),
        payload: { reference: ' AUTH-9 ' },
        confirmedBy: 'staff-1',
      }),
    );
    const again = await refusal(
      confirmPayment({
        orderId,
        scope: vendor('v-1'),
        payload: { reference: 'AUTH-9' },
        confirmedBy: 'staff-1',
      }),
    );

    expect(blank).toMatchObject({
      code: 'invalidPaymentDetails',
      field: 'reference',
    });
    expect(paid).toMatchObject({
      status: 'paid',
      paymentReference: 'AUTH-9',
      paymentConfirmedBy: 'staff-1',
    });
    expect(again).toMatchObject({
      code: 'orderNotAwaitingPayment',
      standing: 'paid',
    });
  });

  it('answers a confirmation that lost the race to an expiry as not awaiting payment', async () => {
    const { run, refusal, orderId, stores } = await waiting();
    const lost = {
      ...stores.orders,
      confirmPayment: () =>
        Effect.flatMap(
          stores.orders.endAwaitingPayment(orderId, 'buyer', new Date()),
          () => Effect.succeed(undefined),
        ),
    };

    const refused = await refusal(
      confirmPayment({
        orderId,
        scope: operator,
        payload: { reference: 'AUTH-9' },
        confirmedBy: 'op',
      }).pipe(Effect.provideService(ProductOrderStoreTag, lost)),
    );
    const fresh = await waiting();
    const vanished = {
      ...fresh.stores.orders,
      confirmPayment: () =>
        Effect.flatMap(fresh.stores.orders.remove(fresh.orderId), () =>
          Effect.succeed(undefined),
        ),
    };
    const removed = await fresh.refusal(
      confirmPayment({
        orderId: fresh.orderId,
        scope: operator,
        payload: { reference: 'AUTH-9' },
        confirmedBy: 'op',
      }).pipe(Effect.provideService(ProductOrderStoreTag, vanished)),
    );

    const gone = await run(
      Effect.flip(
        Effect.gen(function* () {
          const store = yield* ProductOrderStoreTag;
          yield* store.remove(orderId);
          return yield* confirmPayment({
            orderId,
            scope: operator,
            payload: { reference: 'AUTH-9' },
            confirmedBy: 'op',
          });
        }),
      ),
    );

    expect(refused).toMatchObject({
      code: 'orderNotAwaitingPayment',
      standing: 'cancelled',
    });
    expect(gone).toMatchObject({ code: 'notFound' });
    expect(removed).toMatchObject({ code: 'notFound' });
  });

  it('refuses another vendor’s order as though it did not exist', async () => {
    const { refusal, orderId } = await waiting();

    expect(
      await refusal(
        confirmPayment({
          orderId,
          scope: vendor('v-2'),
          payload: { reference: 'A' },
          confirmedBy: 's',
        }),
      ),
    ).toMatchObject({ code: 'notFound' });
  });

  it('sets a payment link checked against the provider dictionary', async () => {
    const { run, refusal, orderId } = await waiting();

    const set = await run(
      withProviders(
        setPaymentLink({
          orderId,
          scope: vendor('v-1'),
          payload: {
            url: 'https://pay.acq.example/p/1',
            providerKey: 'acq',
          },
          setBy: 'staff-1',
        }),
      ),
    );
    const foreign = await refusal(
      withProviders(
        setPaymentLink({
          orderId,
          scope: vendor('v-1'),
          payload: { url: 'https://evil.example/p', providerKey: 'acq' },
          setBy: 'staff-1',
        }),
      ),
    );

    expect(set).toMatchObject({
      paymentLinkUrl: 'https://pay.acq.example/p/1',
      paymentLinkProviderName: 'Acquirer',
      paymentLinkSetBy: 'staff-1',
    });
    expect(foreign).toMatchObject({
      code: 'invalidPaymentDetails',
      field: 'url',
    });
  });

  it('refuses a link on an order no longer waiting', async () => {
    const { run, refusal, orderId, stores } = await waiting();
    const raced = {
      ...stores.orders,
      setPaymentLink: () =>
        Effect.flatMap(
          stores.orders.endAwaitingPayment(orderId, 'buyer', new Date()),
          () => Effect.succeed(undefined),
        ),
    };

    const refused = await refusal(
      withProviders(
        setPaymentLink({
          orderId,
          scope: operator,
          payload: { url: 'https://x.example', providerKey: 'other' },
          setBy: 'op',
        }),
      ).pipe(Effect.provideService(ProductOrderStoreTag, raced)),
    );
    const after = await refusal(
      withProviders(
        setPaymentLink({
          orderId,
          scope: operator,
          payload: { url: 'https://x.example', providerKey: 'other' },
          setBy: 'op',
        }),
      ),
    );
    await run(Effect.void);

    expect(refused).toMatchObject({ code: 'orderNotAwaitingPayment' });
    expect(after).toMatchObject({ code: 'orderNotAwaitingPayment' });
  });

  it('expires every overdue order once, and leaves one a confirmation won', async () => {
    const { run, orderId, stores } = await waiting();
    const later = new Date(Date.now() + 120_000);
    const raced = {
      ...stores.orders,
      endAwaitingPayment: () => Effect.succeed(undefined),
    };

    const lost = await run(
      expireOverduePayments(later).pipe(
        Effect.provideService(ProductOrderStoreTag, raced),
      ),
    );
    const expired = await run(expireOverduePayments(later));
    const again = await run(expireOverduePayments(later));

    expect(lost).toBe(0);
    expect(expired).toBe(1);
    expect(again).toBe(0);
    expect(await run(stores.orders.get(orderId))).toMatchObject({
      status: 'cancelled',
      cancelCause: 'payment-expired',
    });
  });
});
