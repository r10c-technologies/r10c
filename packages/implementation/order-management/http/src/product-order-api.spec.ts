import {
  type EntityApiContext,
  IdempotencyKeyTag,
  RequestPrincipalTag,
} from '@entifix/business';
import { makeEntityEnvelope } from '@entifix/core';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import { ObjectStoreTag } from '@r10c/business-ts-object-storage';
import { makeInMemoryObjectStore } from '@r10c/business-ts-object-storage/testing';
import {
  AccessLinkHours,
  AccessLinkIntervalSeconds,
  AdjustMaxPercentTag,
  BuyerNotifierTag,
  CancelWindowSeconds,
  CheckoutGroup,
  CheckoutGroupStoreTag,
  digestOf,
  EvidenceLimits,
  OrderItem,
  PaymentLinkProvidersTag,
  ProductOrder,
  ProductOrderStoreTag,
  ProductRatingStoreTag,
  ReceiptDays,
  ReturnRequestStoreTag,
  ReturnWindow,
  StorefrontUrl,
} from '@r10c/business-ts-order-management';
import {
  documentOrder,
  makeInMemoryOrderStores,
  makeInMemoryProductRatingStore,
  makeInMemoryReturnRequestStore,
  makeRecordingBuyerNotifier,
} from '@r10c/business-ts-order-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  checkoutGroupApi,
  productOrderApi,
  productOrderEndpoints,
  productReturnApi,
  returnRequestApi,
} from './product-order-api.js';

const GROUP = '2c3d9a10-1f5e-4a9b-8e0f-5b2f7c1e6d40';
const NONCE = 'the-nonce';

const context = (principal?: Record<string, unknown>): EntityApiContext => ({
  ...(principal === undefined
    ? {}
    : { principal: principal as unknown as EntityApiContext['principal'] }),
  links: {
    record: id => [{ rel: 'self', href: `/api/x/${String(id)}` }],
    collection: () => [],
  },
});
const operator = context({ partyRole: 'operator' });

const anOrder = (vendorId = 'v-1') =>
  documentOrder(
    Object.assign(new ProductOrder('buyer-1'), {
      vendorId,
      groupId: GROUP,
      paymentMethod: 'card',
      items: [new OrderItem('offering-1', 'Lámpara Aurora', 1, 10, 'GTQ')],
    }),
  );

/**
 * One pair of stores per case; the coordinator accepts every cancellation and
 * answers the flow to follow. The windows are the two dials the group is
 * stamped from; a window of nought has closed by the time anyone asks.
 */
const world = (windows = { cancelWindowSeconds: 600, receiptDays: 30 }) => {
  const stores = makeInMemoryOrderStores();
  const requests = makeInMemoryReturnRequestStore();
  const ratings = makeInMemoryProductRatingStore();
  const notifier = makeRecordingBuyerNotifier();
  const started: { recipe: string; input: unknown }[] = [];
  const flows = makeScriptedFlowStarter((recipe, input) => {
    started.push({ recipe, input });
    return recipe === 'cancellation' ||
      recipe === 'return' ||
      recipe === 'adjustment'
      ? acceptedAnswer('flow-1')
      : undefined;
  });
  const layer = Layer.mergeAll(
    Layer.succeed(ProductOrderStoreTag, stores.orders),
    Layer.succeed(CheckoutGroupStoreTag, stores.groups),
    Layer.succeed(FlowStarterTag, flows),
    Layer.succeed(CancelWindowSeconds, windows.cancelWindowSeconds),
    Layer.succeed(ReceiptDays, windows.receiptDays),
    Layer.succeed(PaymentLinkProvidersTag, [
      { key: 'other', name: 'Other', hosts: [] },
    ]),
    Layer.succeed(ObjectStoreTag, makeInMemoryObjectStore()),
    Layer.succeed(EvidenceLimits, { maxBytes: 1024, maxCount: 3 }),
    Layer.succeed(ReturnWindow, { days: 30 }),
    Layer.succeed(ReturnRequestStoreTag, requests),
    Layer.succeed(ProductRatingStoreTag, ratings.store),
    Layer.succeed(BuyerNotifierTag, notifier),
    Layer.succeed(AdjustMaxPercentTag, 15),
    // An adjustment's mail carries the buyer's way back (ADR 0076 §6).
    Layer.succeed(AccessLinkHours, 24),
    Layer.succeed(StorefrontUrl, 'http://shop.test'),
  );
  type R =
    | ProductOrderStoreTag
    | CheckoutGroupStoreTag
    | FlowStarterTag
    | CancelWindowSeconds
    | ReceiptDays
    | PaymentLinkProvidersTag
    | ObjectStoreTag
    | EvidenceLimits
    | ReturnWindow
    | ReturnRequestStoreTag
    | ProductRatingStoreTag
    | BuyerNotifierTag
    | AdjustMaxPercentTag
    | AccessLinkHours
    | StorefrontUrl;
  return {
    stores,
    requests,
    ratings,
    notifier,
    started,
    run: <A, E>(effect: Effect.Effect<A, E, R>) =>
      Effect.runPromise(Effect.provide(effect, layer)),
    refusal: <A, E>(effect: Effect.Effect<A, E, R>) =>
      Effect.runPromise(Effect.flip(Effect.provide(effect, layer))) as Promise<{
        code: string;
      }>,
  };
};

const keyed = <A, E, R>(effect: Effect.Effect<A, E, R>, key: string) =>
  Effect.provideService(effect, IdempotencyKeyTag, key);

const [cancel, returnVerb, confirmPaymentVerb, setLinkVerb, attachVerb] =
  productOrderApi.options.useCases;
const [
  buyerCancellation,
  buyerReceiptRead,
  accessRedemption,
  receiptMail,
  claim,
  release,
  confirm,
  providersRead,
  awaitingPayment,
  dispatch,
  close,
  buyerEvidenceAttach,
  buyerEvidenceRead,
  staffEvidenceRead,
  returnClaim,
  returnRelease,
  returnSettlement,
  buyerReturnRequest,
  buyerReturnWithdrawal,
  buyerAdjustmentAcceptance,
  buyerAdjustmentRejection,
  adjustmentClaim,
  adjustmentFailure,
  adjustmentApplication,
  buyerRating,
] = productOrderEndpoints;
const adjustVerb = productOrderApi.options.useCases.at(
  -1,
) as (typeof productOrderApi.options.useCases)[number];

/** A flow step's body: the record's members, flat — an envelope's `data`. */
const flatOf = (...args: Parameters<typeof makeEntityEnvelope>) =>
  (makeEntityEnvelope(...args) as unknown as { data: Record<string, unknown> })
    .data;

/** The buyer's contact as the checkout step carries it: nested. */
const CONTACT = {
  name: 'Ana López',
  phone: '5555-1234',
  email: 'ana@correo.com',
  destination: {
    departamento: '01',
    municipio: '0108',
    addressLine: '5a avenida 12-34',
  },
};

/** `null` opens a counter sale's group, which names no contact. */
const open = (contact: unknown = CONTACT) => {
  // The step carries the group's own members flat, and the contact nested:
  // the serialized empty `contact` rows are not what a step sends.
  const members = flatOf(
    CheckoutGroup,
    Object.assign(new CheckoutGroup(), {
      id: GROUP,
      buyerId: 'buyer-1',
      cancelDigest: digestOf(NONCE),
    }),
  );
  delete members['contact'];
  return checkoutGroupApi.options.override.create.handler(
    { payload: contact === null ? members : { ...members, contact } },
    operator,
  );
};

const place = (order: ProductOrder, extraLines: unknown[] = []) => {
  const payload = flatOf(ProductOrder, order);
  payload['items'] = [...(payload['items'] as unknown[]), ...extraLines];
  return productOrderApi.options.override.create.handler({ payload }, operator);
};

const at = (handler: { handler: (input: never) => unknown }, input: object) =>
  handler.handler(input as never) as Effect.Effect<
    { data: { id: string; status: string } },
    never,
    never
  >;

/** A group with one placed order in it, its id answered. */
const seeded = async (w: ReturnType<typeof world>) => {
  await w.run(open());
  const placed = await w.run(place(anOrder()));
  return placed.data.id as string;
};

describe('the declarations', () => {
  it('read behind the grant and write only by crossing, narrowed per caller', () => {
    for (const api of [productOrderApi, checkoutGroupApi]) {
      expect(api.options.guard).toEqual({
        read: { kind: 'permission' },
        write: { kind: 'crossing', organization: false },
      });
      expect(api.options.override.create.idempotent).toBe('unit');
    }
    expect(buyerReceiptRead.descriptor.guard).toEqual({ kind: 'public' });
  });
});

describe('a checkout', () => {
  it('opens the group under the flow’s id and places each vendor’s order into it', async () => {
    const w = world();

    const group = await w.run(keyed(open(), 'g-1'));
    const first = await w.run(place(anOrder('v-1')));
    await w.run(place(anOrder('v-2')));

    expect(group.data.id).toBe(GROUP);
    expect(first.data).toMatchObject({ vendorId: 'v-1', status: 'pending' });
    // The flow binds both from the answer, each by its own name.
    expect(first).toMatchObject({
      orderId: first.data.id,
      orderNumber: (first.data as { number?: string }).number,
    });
    const stored = await w.run(w.stores.groups.get(GROUP));
    expect(stored?.orderIds).toHaveLength(2);
    expect(stored?.contact).toEqual([
      expect.objectContaining({ name: 'Ana López', phone: '+50255551234' }),
    ]);
  });

  it('opens a counter sale’s group with no contact, and refuses one it cannot deliver to', async () => {
    const counter = world();
    const refused = world();

    await counter.run(open(null));
    const invalid = await refused.refusal(open({ name: 'Ana' }));

    expect(
      (await counter.run(counter.stores.groups.get(GROUP)))?.contact,
    ).toEqual([]);
    expect(invalid.code).toBe('invalid');
  });

  it('refuses a write whose lines name another vendor', async () => {
    const w = world();
    await w.run(open());

    const refused = await w.refusal(
      place(anOrder('v-1'), [
        {
          offeringId: 'x',
          vendorId: 'v-2',
          quantity: 1,
          amount: 1,
          currency: 'GTQ',
        },
      ]),
    );

    expect(refused.code).toBe('invalidBody');
  });

  it('refuses a write that carries no lines at all', async () => {
    const w = world();
    await w.run(open());
    const payload = flatOf(ProductOrder, anOrder());
    delete payload['items'];

    const refused = await w.refusal(
      productOrderApi.options.override.create.handler({ payload }, operator),
    );

    expect(refused.code).toBe('invalidBody');
  });

  it('compensates an order and a group, and says when there was nothing', async () => {
    const w = world();
    const orderId = await seeded(w);
    const removeOrder = productOrderApi.options.override.delete.handler;
    const removeGroup = checkoutGroupApi.options.override.delete.handler;

    const order = await w.run(removeOrder({ params: { id: orderId } }));
    const group = await w.run(removeGroup({ params: { id: GROUP } }));
    const again = await w.run(removeGroup({ params: { id: GROUP } }));
    const gone = await w.run(removeOrder({ params: { id: orderId } }));

    expect([order, group, again, gone].map(answer => answer.outcome)).toEqual([
      'deleted',
      'deleted',
      'not-found',
      'not-found',
    ]);
  });
});

describe('the crossing moves', () => {
  it('confirm, dispatch and close an order fulfilled', async () => {
    const w = world();
    const orderId = await seeded(w);
    const params = { params: { id: orderId } };

    await w.run(at(confirm, params));
    await w.run(at(dispatch, params));
    const done = await w.run(
      at(close, { ...params, payload: { outcome: 'fulfilled' } }),
    );

    expect(done.data.status).toBe('fulfilled');
  });

  it('keep the guide a dispatch step carries, and none from a body without a number', async () => {
    const w = world();
    const shipped = await seeded(w);
    const handed = await seeded(w);
    for (const id of [shipped, handed]) {
      await w.run(at(confirm, { params: { id } }));
    }

    const withGuide = (await w.run(
      at(dispatch, {
        params: { id: shipped },
        payload: { trackingNumber: 'G-1' },
      }),
    )) as unknown as { data: Record<string, unknown> };
    const counter = (await w.run(
      at(dispatch, {
        params: { id: handed },
        payload: { trackingNumber: '', courierName: 'X' },
      }),
    )) as unknown as { data: Record<string, unknown> };

    expect(withGuide.data).toMatchObject({
      status: 'dispatched',
      courierName: '',
      trackingNumber: 'G-1',
      trackingUrl: '',
    });
    expect(counter.data['status']).toBe('dispatched');
    expect(counter.data['trackingNumber']).toBeUndefined();
  });

  it('close a dispatched parcel cancelled, and refuse a move from the wrong place', async () => {
    const w = world();
    const orderId = await seeded(w);
    const params = { params: { id: orderId } };

    const early = await w.refusal(at(dispatch, params));
    await w.run(at(confirm, params));
    await w.run(at(dispatch, params));
    const refused = await w.run(
      at(close, { ...params, payload: { outcome: 'cancelled' } }),
    );
    const missing = await w.refusal(
      at(close, { params: { id: 'nope' }, payload: { outcome: 'cancelled' } }),
    );

    expect(early.code).toBe('orderNotTransitionable');
    expect(refused.data.status).toBe('cancelled');
    expect(missing.code).toBe('notFound');
  });

  it('claim a paid order, release it, claim it again and settle it closed cancelled', async () => {
    const w = world();
    const orderId = await seeded(w);
    const params = { params: { id: orderId } };
    await w.run(
      w.stores.orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        orderId,
        '2026-11-03T10:00:00.000Z',
      ),
    );

    const claimed = await w.run(keyed(at(claim, params), 'k-1'));
    const replayed = await w.run(keyed(at(claim, params), 'k-1'));
    const released = await w.run(at(release, params));
    const notClaimed = await w.run(at(release, params));
    await w.run(at(claim, params));
    const settled = await w.run(
      keyed(at(close, { ...params, payload: { outcome: 'cancelled' } }), 's-1'),
    );
    const settledAgain = await w.run(
      keyed(at(close, { ...params, payload: { outcome: 'cancelled' } }), 's-1'),
    );

    expect(claimed.data.status).toBe('cancelling');
    expect(replayed.data.status).toBe('cancelling');
    expect(
      [released, notClaimed].map(
        answer => (answer as unknown as { outcome: string }).outcome,
      ),
    ).toEqual(['released', 'not-claimed']);
    expect(settled.data.status).toBe('cancelled');
    expect(settledAgain.data.status).toBe('cancelled');
  });

  it('answer a settle whose command already ran with the order as it stands', async () => {
    const w = world();
    const orderId = await seeded(w);
    const params = { params: { id: orderId } };
    await w.run(
      w.stores.orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        orderId,
        '2026-11-03T10:00:00.000Z',
      ),
    );
    await w.run(keyed(at(claim, params), 'k-1'));

    const answer = await w.run(
      keyed(at(close, { ...params, payload: { outcome: 'cancelled' } }), 'k-1'),
    );

    expect(answer.data.status).toBe('cancelling');
  });

  it('refuse a claim on an order past cancelling, and on one that is not there', async () => {
    const w = world();
    const orderId = await seeded(w);

    const pending = await w.refusal(at(claim, { params: { id: orderId } }));
    const missing = await w.refusal(at(claim, { params: { id: 'nope' } }));

    expect(pending.code).toBe('orderNotCancellable');
    expect(missing.code).toBe('notFound');
  });

  it('answer a replayed claim for an order that has since gone as not found', async () => {
    const w = world();
    const orderId = await seeded(w);
    await w.run(
      w.stores.orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        orderId,
        '2026-11-03T10:00:00.000Z',
      ),
    );
    await w.run(keyed(at(claim, { params: { id: orderId } }), 'k-1'));
    await w.run(w.stores.orders.remove(orderId));

    const refused = await w.refusal(
      keyed(at(claim, { params: { id: orderId } }), 'k-1'),
    );

    expect(refused.code).toBe('notFound');
  });
});

describe('the buyer', () => {
  it('cancels one vendor order with the group’s capability', async () => {
    const w = world();
    const orderId = await seeded(w);
    await w.run(
      w.stores.orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        orderId,
        '2026-11-03T10:00:00.000Z',
      ),
    );

    const answer = await w.run(
      at(buyerCancellation, {
        params: { id: orderId },
        payload: { cancelNonce: NONCE, capabilityDigest: 'cap' },
      }),
    );
    const refused = await w.refusal(
      at(buyerCancellation, { params: { id: orderId }, payload: {} }),
    );

    expect(answer).toMatchObject({
      meta: { type: 'flowAccepted' },
      data: { flowId: 'flow-1' },
    });
    expect(w.started[0]?.input).toMatchObject({
      orderId,
      capabilityDigest: 'cap',
    });
    expect(buyerCancellation.descriptor.accepted).toBe(true);
    expect(refused.code).toBe('cancelNotAuthorized');
  });

  it('reads the receipt back by the capability in a header, and nothing without it', async () => {
    const w = world();
    const orderId = await seeded(w);

    const receipt = (await w.run(
      at(buyerReceiptRead, {
        params: { id: GROUP },
        headers: { 'x-cancel-nonce': NONCE },
      }),
    )) as unknown as {
      group: { data: { id: string } };
      orders: { data: { id: string } }[];
    };
    const refused = await w.refusal(
      at(buyerReceiptRead, { params: { id: GROUP }, headers: {} }),
    );

    expect(receipt.group.data.id).toBe(GROUP);
    expect(receipt.orders.map(order => order.data.id)).toEqual([orderId]);
    expect(refused.code).toBe('cancelNotAuthorized');
  });
});

describe('a mailed access link (ADR 0076 §6)', () => {
  const NEW_NONCE = 'the-new-nonce';
  const redeem = (payload: object) => at(accessRedemption, { payload });

  it('is redeemed once into a new capability the receipt then reads by', async () => {
    const w = world();
    await seeded(w);
    await w.run(
      w.stores.groups.issueAccess(GROUP, {
        digest: digestOf('the-token'),
        expiresAt: new Date(Date.now() + 60_000),
        sentAt: new Date(),
      }),
    );
    const body = { token: 'the-token', capabilityDigest: digestOf(NEW_NONCE) };

    const redeemed = await w.run(redeem(body));
    const spent = await w.refusal(redeem(body));
    const receipt = (await w.run(
      at(buyerReceiptRead, {
        params: { id: GROUP },
        headers: { 'x-cancel-nonce': NEW_NONCE },
      }),
    )) as unknown as { group: { data: Record<string, unknown> } };

    expect(redeemed).toEqual({ id: GROUP });
    expect(spent.code).toBe('cancelNotAuthorized');
    expect(receipt.group.data['id']).toBe(GROUP);
    expect(receipt.group.data).not.toHaveProperty('accessSentAt');
    expect(receipt.group.data).not.toHaveProperty('accessDigest');
    expect(accessRedemption.descriptor.guard).toEqual({ kind: 'public' });
  });

  it('refuses a body with no token', async () => {
    const w = world();
    await seeded(w);

    const refused = await w.refusal(redeem({}));

    expect(refused.code).toBe('cancelNotAuthorized');
  });
});

describe('the receipt outlives the cancel window (ADR 0076 §6)', () => {
  const read = () =>
    at(buyerReceiptRead, {
      params: { id: GROUP },
      headers: { 'x-cancel-nonce': NONCE },
    });
  const cancelling = (orderId: string) =>
    at(buyerCancellation, {
      params: { id: orderId },
      payload: { cancelNonce: NONCE },
    });

  it('reads past the cancel window, and no longer cancels', async () => {
    const w = world({ cancelWindowSeconds: 0, receiptDays: 30 });
    const orderId = await seeded(w);

    const receipt = (await w.run(read())) as unknown as {
      group: { data: { id: string; receiptEndsAt: string } };
    };
    const refused = await w.refusal(cancelling(orderId));

    expect(receipt.group.data.id).toBe(GROUP);
    expect(Date.parse(receipt.group.data.receiptEndsAt)).toBeGreaterThan(
      Date.now(),
    );
    expect(refused.code).toBe('cancelNotAuthorized');
    expect(w.started).toEqual([]);
  });

  it('does neither once the receipt window has ended', async () => {
    const w = world({ cancelWindowSeconds: 0, receiptDays: 0 });
    const orderId = await seeded(w);

    const refusals = [
      (await w.refusal(read())).code,
      (await w.refusal(cancelling(orderId))).code,
    ];

    expect(refusals).toEqual(['cancelNotAuthorized', 'cancelNotAuthorized']);
    expect(w.started).toEqual([]);
  });
});

describe('the staff cancel verb', () => {
  it('cancels the caller’s own order and hides another vendor’s', async () => {
    const w = world();
    const orderId = await seeded(w);
    await w.run(
      w.stores.orders.markPaid(
        { consumer: 'c', eventId: 'e' },
        orderId,
        '2026-11-03T10:00:00.000Z',
      ),
    );
    const own = context({ partyRole: 'vendor', organizationId: 'v-1' });
    const other = context({ partyRole: 'vendor', organizationId: 'v-2' });

    const answer = await w.run(
      cancel.handler({ params: { id: orderId } }, own) as never,
    );
    const hidden = await w.refusal(
      cancel.handler({ params: { id: orderId } }, other) as never,
    );
    const nobody = await w.refusal(
      cancel.handler({ params: { id: orderId } }, context()) as never,
    );

    expect(answer).toMatchObject({
      meta: { type: 'flowAccepted' },
      data: { flowId: 'flow-1' },
    });
    expect(cancel.accepted).toBe(true);
    expect(hidden.code).toBe('notFound');
    expect(nobody.code).toBe('notFound');
  });
});

describe('the receipt mail step (ADR 0076 §6)', () => {
  it('is a crossing on its own permission, remembered at the edge', () => {
    expect(receiptMail.descriptor.guard).toEqual({
      kind: 'crossing',
      permission: 'order-management:checkout-group:send-receipt',
      organization: false,
    });
    expect(receiptMail.descriptor.idempotent).toBe('edge');
    // A seller's retried confirmation answers the first (#667).
    expect(confirmPaymentVerb.idempotent).toBe('edge');
    expect(setLinkVerb.idempotent).toBe('edge');
  });

  it('mails the buyer and answers the outcome alone', async () => {
    const w = world();
    await seeded(w);
    const notifier = makeRecordingBuyerNotifier();

    const answer = await w.run(
      at(receiptMail, { params: { id: GROUP } }).pipe(
        Effect.provideService(BuyerNotifierTag, notifier),
        Effect.provideService(AccessLinkHours, 24),
        Effect.provideService(StorefrontUrl, 'http://shop.test'),
      ),
    );

    expect(answer).toEqual({ id: GROUP, outcome: 'sent' });
    expect(notifier.sent).toHaveLength(1);
  });
});

describe('Mi cuenta opening a receipt (#826)', () => {
  const [openReceipt] = checkoutGroupApi.options.useCases;
  const opening = (partyId: string) =>
    openReceipt?.handler(
      { params: { id: GROUP } },
      context({ partyRole: 'buyer', partyId }),
    ) as Effect.Effect<{ token: string }, never, never>;

  it('answers the buyer who placed the group a token the redemption takes', async () => {
    const w = world();
    await seeded(w);

    const { token } = await w.run(opening('buyer-1'));
    const redeemed = await w.run(
      at(accessRedemption, {
        payload: { token, capabilityDigest: digestOf('mine') },
      }),
    );

    expect(openReceipt?.guard).toEqual({ kind: 'permission' });
    expect(redeemed).toEqual({ id: GROUP });
  });

  it('answers anybody else as if there were no such group', async () => {
    const w = world();
    await seeded(w);

    expect((await w.refusal(opening('buyer-2'))).code).toBe('notFound');
  });
});

describe('find my order (ADR 0076 §6)', () => {
  const [, sendLink] = checkoutGroupApi.options.useCases;

  it('opens only to the storefront’s own crossing token', () => {
    expect(sendLink?.guard).toEqual({
      kind: 'crossing',
      organization: false,
      caller: 'storefront',
    });
    expect(sendLink?.accepted).toBe(true);
  });

  it('answers the same whatever matched', async () => {
    const w = world();
    await seeded(w);
    const notifier = makeRecordingBuyerNotifier();

    const answer = await w.run(
      (
        sendLink?.handler({
          payload: { number: 'ZZZZ-ZZZZ', email: 'x@y.z' },
        }) as Effect.Effect<unknown, never, never>
      ).pipe(
        Effect.provideService(BuyerNotifierTag, notifier),
        Effect.provideService(AccessLinkHours, 24),
        Effect.provideService(AccessLinkIntervalSeconds, 300),
        Effect.provideService(StorefrontUrl, 'http://shop.test'),
      ),
    );

    expect(answer).toEqual({ accepted: true });
    expect(notifier.sent).toEqual([]);
  });
});

describe('a payment-link order (ADR 0081)', () => {
  const own = context({
    partyRole: 'vendor',
    organizationId: 'v-1',
    partyId: 'staff-1',
  });
  const waiting = async (w: ReturnType<typeof world>) => {
    const orderId = await seeded(w);
    const moved = await w.run(
      keyed(
        at(awaitingPayment, {
          params: { id: orderId },
          payload: { paymentWindowMs: 60_000 },
        }),
        'w-1',
      ),
    );
    return { orderId, moved };
  };

  it('waits by crossing, for the window the coordinator stated', async () => {
    const w = world();
    const { moved } = await waiting(w);

    expect(moved.data.status).toBe('awaiting-payment');
    expect(awaitingPayment.descriptor.guard).toMatchObject({
      kind: 'crossing',
    });
  });

  it('takes the seller’s link and their confirmation, recording who', async () => {
    const w = world();
    const { orderId } = await waiting(w);

    const linked = (await w.run(
      setLinkVerb.handler(
        {
          params: { id: orderId },
          payload: { url: 'https://pay.example/1', providerKey: 'other' },
        },
        own,
      ) as never,
    )) as { data: Record<string, unknown> };
    const paid = (await w.run(
      confirmPaymentVerb.handler(
        { params: { id: orderId }, payload: { reference: 'AUTH-1' } },
        own,
      ) as never,
    )) as { data: Record<string, unknown> };
    const userOnly = await w.refusal(
      confirmPaymentVerb.handler(
        { params: { id: orderId }, payload: { reference: 'AUTH-1' } },
        context({ partyRole: 'operator', userId: 'u-1' }),
      ) as never,
    );

    expect(linked.data).toMatchObject({
      paymentLinkUrl: 'https://pay.example/1',
      paymentLinkSetBy: 'staff-1',
    });
    expect(paid.data).toMatchObject({
      status: 'paid',
      paymentReference: 'AUTH-1',
      paymentConfirmedBy: 'staff-1',
    });
    expect(userOnly.code).toBe('orderNotAwaitingPayment');
  });

  it('takes a receipt from the buyer by the capability and from the seller, and serves each back', async () => {
    const w = world();
    const { orderId } = await waiting(w);
    const pdf = new TextEncoder().encode('%PDF-1.7 the receipt');
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const fromBuyer = (await w.run(
      at(buyerEvidenceAttach, {
        params: { id: orderId },
        headers: { 'x-cancel-nonce': NONCE },
        payload: { bytes: pdf, contentType: 'application/pdf' },
      }) as never,
    )) as { paymentEvidence: { id: string; kept: boolean }[] };
    const fromSeller = (await w.run(
      attachVerb.handler(
        {
          params: { id: orderId },
          payload: { bytes: png, contentType: 'image/png' },
        },
        own,
      ) as never,
    )) as { data: { paymentEvidence: { id: string }[] } };
    const [pdfId, pngId] = fromSeller.data.paymentEvidence.map(e => e.id);

    const read = (await w.run(
      at(buyerEvidenceRead, {
        params: { id: orderId, evidenceId: pdfId },
        headers: { 'x-cancel-nonce': NONCE },
      }) as never,
    )) as { contentType: string; headers: Record<string, string> };
    const staffRead = (await w.run(
      Effect.provideService(
        at(staffEvidenceRead, {
          params: { id: orderId, evidenceId: pngId },
        }) as never,
        RequestPrincipalTag,
        { partyRole: 'vendor', organizationId: 'v-1' } as never,
      ),
    )) as { bytes: Uint8Array; headers: Record<string, string> };

    expect(fromBuyer.paymentEvidence).toMatchObject([
      { contentType: 'application/pdf', attachedBy: 'buyer', kept: true },
    ]);
    expect(fromBuyer.paymentEvidence[0]).not.toHaveProperty('objectKey');
    expect(read).toMatchObject({
      contentType: 'application/pdf',
      headers: {
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
        'cache-control': 'private, no-store',
        'content-disposition': 'attachment; filename="comprobante.pdf"',
      },
    });
    expect(staffRead.bytes).toEqual(png);
    expect(staffRead.headers).not.toHaveProperty('content-disposition');
    expect(staffEvidenceRead.descriptor.guard).toEqual({
      kind: 'permission',
      permission: 'order-management:product-order:read',
    });
    expect(buyerEvidenceAttach.descriptor.guard).toEqual({ kind: 'public' });
  });

  it('lists the providers a seller may name', async () => {
    const w = world();

    expect(await w.run(at(providersRead, {}) as never)).toEqual({
      items: [{ key: 'other', name: 'Other', hosts: [] }],
    });
  });

  it('lets the buyer withdraw it on the spot, with no flow', async () => {
    const w = world();
    const { orderId } = await waiting(w);

    const answer = (await w.run(
      at(buyerCancellation, {
        params: { id: orderId },
        payload: { cancelNonce: NONCE },
      }),
    )) as unknown as { meta: { type: string }; data: { status: string } };

    expect(answer.meta.type).toBe('entity');
    expect(answer.data.status).toBe('cancelled');
    expect(w.started).toEqual([]);
  });
});

describe('a return (ADR 0089)', () => {
  /** The seeded order, handed over: confirmed, dispatched and fulfilled. */
  const handedOver = async (w: ReturnType<typeof world>) => {
    const orderId = await seeded(w);
    for (const move of [
      'confirm',
      'mark-dispatched',
      'close-fulfilled',
    ] as const)
      await w.run(w.stores.orders.move(orderId, move, undefined));
    return orderId;
  };

  it('starts the return flow on the caller’s own order, and hides another vendor’s', async () => {
    const w = world();
    const orderId = await handedOver(w);
    const own = context({
      partyRole: 'vendor',
      organizationId: 'v-1',
      partyId: 'staff-1',
    });
    const payload = { lines: [{ itemIndex: 0, quantity: 1 }], reason: 'Roto' };

    const answer = await w.run(
      returnVerb.handler({ params: { id: orderId }, payload }, own) as never,
    );
    const hidden = await w.refusal(
      returnVerb.handler(
        { params: { id: orderId }, payload },
        context({ partyRole: 'vendor', organizationId: 'v-2', partyId: 'x' }),
      ) as never,
    );

    expect(answer).toMatchObject({ meta: { type: 'flowAccepted' } });
    expect(returnVerb.accepted).toBe(true);
    expect(w.started.at(-1)).toMatchObject({
      recipe: 'return',
      input: { orderId, recordedBy: 'staff-1', reason: 'Roto' },
    });
    expect(hidden.code).toBe('notFound');
  });

  it('claims, settles and releases a return as the flow dispatches it', async () => {
    const w = world();
    const orderId = await handedOver(w);
    await w.run(
      returnVerb.handler(
        {
          params: { id: orderId },
          payload: { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
        },
        context({ partyRole: 'operator', partyId: 'op' }),
      ) as never,
    );
    const claimPayload = w.started.at(-1)?.input as { returnId: string };

    const claimed = await w.run(
      keyed(at(returnClaim, { payload: claimPayload }), 'c-1'),
    );
    const settled = await w.run(
      at(returnSettlement, { params: { id: claimPayload.returnId } }),
    );
    const notClaimed = await w.run(
      at(returnRelease, { params: { id: claimPayload.returnId } }) as never,
    );
    const missing = await w.refusal(
      at(returnSettlement, { params: { id: 'nope' } }) as never,
    );

    expect(claimed.data).toMatchObject({ status: 'pending' });
    expect(settled.data).toMatchObject({ status: 'settled' });
    expect(notClaimed).toEqual({
      id: claimPayload.returnId,
      outcome: 'not-claimed',
    });
    expect(missing.code).toBe('notFound');
    expect(await w.run(w.stores.orders.get(orderId))).toMatchObject({
      status: 'returned',
    });
  });

  it('releases a claim its refund refused', async () => {
    const w = world();
    const orderId = await handedOver(w);
    await w.run(
      returnVerb.handler(
        {
          params: { id: orderId },
          payload: { lines: [{ itemIndex: 0, quantity: 1 }], reason: '' },
        },
        context({ partyRole: 'operator', partyId: 'op' }),
      ) as never,
    );
    const claimPayload = w.started.at(-1)?.input as { returnId: string };
    await w.run(at(returnClaim, { payload: claimPayload }));

    expect(
      await w.run(
        at(returnRelease, { params: { id: claimPayload.returnId } }) as never,
      ),
    ).toEqual({ id: claimPayload.returnId, outcome: 'released' });
  });

  it('reads returns narrowed as orders are, and writes none by a save', () => {
    expect(productReturnApi.options.verbs).toEqual(['list', 'get']);
  });
});

describe("a buyer's return request (ADR 0090)", () => {
  const handedOver = async (w: ReturnType<typeof world>) => {
    const orderId = await seeded(w);
    for (const move of [
      'confirm',
      'mark-dispatched',
      'close-fulfilled',
    ] as const)
      await w.run(w.stores.orders.move(orderId, move, undefined));
    return orderId;
  };
  const [accept, decline] = returnRequestApi.options.useCases;
  const vendor = context({
    partyRole: 'vendor',
    organizationId: 'v-1',
    partyId: 'staff-1',
  });
  const ask = (w: ReturnType<typeof world>, orderId: string, nonce = NONCE) =>
    at(buyerReturnRequest, {
      params: { id: orderId },
      payload: {
        cancelNonce: nonce,
        lines: [{ itemIndex: 0, quantity: 1 }],
        reason: 'damaged',
      },
    });

  it("opens with the receipt's capability, shows on the receipt, and is withdrawn by it", async () => {
    const w = world();
    const orderId = await handedOver(w);

    const asked = await w.run(ask(w, orderId));
    const refused = await w.refusal(ask(w, orderId, 'wrong'));
    const receipt = (await w.run(
      at(buyerReceiptRead, {
        params: { id: GROUP },
        headers: { 'x-cancel-nonce': NONCE },
      }),
    )) as unknown as { returnRequests: { data: { status: string } }[] };
    const withdrawn = await w.run(
      at(buyerReturnWithdrawal, {
        params: { id: asked.data.id },
        payload: { cancelNonce: NONCE },
      }),
    );

    expect(asked.data.status).toBe('requested');
    expect(refused.code).toBe('cancelNotAuthorized');
    expect(receipt.returnRequests.map(request => request.data.status)).toEqual([
      'requested',
    ]);
    expect(withdrawn.data.status).toBe('withdrawn');
  });

  it('is accepted by its vendor into a return flow keyed on it', async () => {
    const w = world();
    const orderId = await handedOver(w);
    const asked = await w.run(ask(w, orderId));

    const answer = await w.run(
      accept.handler(
        { params: { id: asked.data.id }, payload: { mode: 'pickup' } },
        vendor,
      ) as never,
    );

    expect(answer).toMatchObject({ meta: { type: 'flowAccepted' } });
    expect(accept.accepted).toBe(true);
    expect(w.started.at(-1)).toMatchObject({
      recipe: 'return',
      input: { orderId, mode: 'pickup', requestId: asked.data.id },
    });
  });

  it('is declined by its vendor, and hidden from another', async () => {
    const w = world();
    const orderId = await handedOver(w);
    const asked = await w.run(ask(w, orderId));

    const hidden = await w.refusal(
      decline.handler(
        { params: { id: asked.data.id }, payload: { reason: 'x' } },
        context({ partyRole: 'vendor', organizationId: 'v-2', partyId: 'y' }),
      ) as never,
    );
    const declined = (await w.run(
      decline.handler(
        { params: { id: asked.data.id }, payload: { reason: 'Usado' } },
        vendor,
      ) as never,
    )) as { data: { status: string; declineReason: string } };

    expect(hidden.code).toBe('notFound');
    expect(declined.data).toMatchObject({
      status: 'declined',
      declineReason: 'Usado',
    });
  });
});

describe('a measured adjustment before payment (ADR 0092)', () => {
  const own = context({
    partyRole: 'vendor',
    organizationId: 'v-1',
    partyId: 'staff-1',
  });
  /** Twenty pieces held on one reservation, waiting for a payment link. */
  const waiting = async (w: ReturnType<typeof world>) => {
    await w.run(open());
    const placed = await w.run(
      place(
        documentOrder(
          Object.assign(new ProductOrder('buyer-1'), {
            vendorId: 'v-1',
            groupId: GROUP,
            paymentMethod: 'link',
            items: [
              new OrderItem('offering-1', 'Cadena', 20, 10, 'GTQ', 'res-1'),
            ],
          }),
        ),
      ),
    );
    const orderId = placed.data.id as string;
    await w.run(
      keyed(
        at(awaitingPayment, {
          params: { id: orderId },
          payload: { paymentWindowMs: 60_000 },
        }),
        'w-1',
      ),
    );
    return orderId;
  };
  const propose = (w: ReturnType<typeof world>, orderId: string) =>
    w.run(
      adjustVerb.handler(
        {
          params: { id: orderId },
          payload: { lines: [{ itemIndex: 0, quantity: 22 }] },
        },
        own,
      ) as never,
    ) as Promise<{ data: Record<string, unknown> }>;

  it('proposes as the seller, and lets the buyer reject it by the receipt’s capability alone', async () => {
    const w = world();
    const orderId = await waiting(w);

    const proposed = await propose(w, orderId);
    const rejected = await w.run(
      at(buyerAdjustmentRejection, {
        params: { id: orderId },
        payload: {
          cancelNonce: NONCE,
          adjustmentId: proposed.data['adjustmentId'],
        },
      }),
    );
    const forged = await w.refusal(
      at(buyerAdjustmentRejection, {
        params: { id: orderId },
        payload: { cancelNonce: 'forged', adjustmentId: 'x' },
      }),
    );

    expect(proposed.data).toMatchObject({
      adjustmentStatus: 'proposed',
      adjustmentTotal: 220,
    });
    expect(rejected.data).toMatchObject({ adjustmentStatus: 'rejected' });
    expect(forged.code).toBe('cancelNotAuthorized');
    expect(buyerAdjustmentRejection.descriptor.guard).toEqual({
      kind: 'public',
    });
  });

  it('starts the adjustment flow on the buyer’s acceptance, which claims and applies it by crossing', async () => {
    const w = world();
    const orderId = await waiting(w);
    const proposed = await propose(w, orderId);
    const adjustmentId = String(proposed.data['adjustmentId']);
    const params = { id: orderId, adjustmentId };

    const accepted = (await w.run(
      at(buyerAdjustmentAcceptance, {
        params: { id: orderId },
        payload: { cancelNonce: NONCE, adjustmentId, capabilityDigest: 'cap' },
      }),
    )) as unknown;
    const claimed = await w.run(at(adjustmentClaim, { params }));
    const applied = await w.run(
      at(adjustmentApplication, {
        params,
        payload: {
          linesRevision: 0,
          lines: [
            {
              itemIndex: 0,
              quantity: 22,
              lineTotal: 220,
              taxableBase: 196,
              taxAmount: 24,
              taxRate: 1200,
            },
          ],
          netAmount: 196,
          taxAmount: 24,
          totalAmount: 220,
        },
      }),
    );
    const notClaimed = await w.run(at(adjustmentFailure, { params }));

    expect(accepted).toMatchObject({ meta: { type: 'flowAccepted' } });
    expect(w.started.at(-1)).toMatchObject({
      recipe: 'adjustment',
      input: { orderId, adjustmentId, capabilityDigest: 'cap' },
    });
    expect(claimed.data).toMatchObject({ adjustmentStatus: 'accepted' });
    expect(applied.data).toMatchObject({
      adjustmentStatus: 'applied',
      totalAmount: 220,
    });
    expect(notClaimed).toEqual({ id: orderId, outcome: 'not-claimed' });
    for (const crossingRoute of [
      adjustmentClaim,
      adjustmentFailure,
      adjustmentApplication,
    ])
      expect(crossingRoute.descriptor.guard).toMatchObject({
        kind: 'crossing',
      });
  });

  it('fails a claimed adjustment its flow undid, and accepts with no capability digest', async () => {
    const w = world();
    const orderId = await waiting(w);
    const proposed = await propose(w, orderId);
    const params = {
      id: orderId,
      adjustmentId: String(proposed.data['adjustmentId']),
    };

    await w.run(
      at(buyerAdjustmentAcceptance, {
        params: { id: orderId },
        payload: { cancelNonce: NONCE, adjustmentId: params.adjustmentId },
      }),
    );
    await w.run(at(adjustmentClaim, { params }));
    const failed = await w.run(at(adjustmentFailure, { params }));

    expect(w.started.at(-1)?.input).not.toHaveProperty('capabilityDigest');
    expect(failed).toEqual({ id: orderId, outcome: 'failed' });
  });
});

describe('a buyer rating a fulfilled order (ADR 0094)', () => {
  const rate = (orderId: string, nonce = NONCE, stars = 4) =>
    at(buyerRating, {
      params: { id: orderId },
      payload: {
        cancelNonce: nonce,
        ratings: [{ offeringId: 'offering-1', stars }],
      },
    });

  it('rates with the receipt’s capability once the order reached its buyer', async () => {
    const w = world();
    const orderId = await seeded(w);
    expect((await w.refusal(rate(orderId))).code).toBe('orderNotRatable');
    for (const move of [
      'confirm',
      'mark-dispatched',
      'close-fulfilled',
    ] as const)
      await w.run(w.stores.orders.move(orderId, move, undefined));

    expect(await w.run(rate(orderId))).toEqual({
      ratings: [{ offeringId: 'offering-1', stars: 4 }],
    });
    expect((await w.refusal(rate(orderId, 'wrong'))).code).toBe(
      'cancelNotAuthorized',
    );
    expect(w.ratings.announced).toHaveLength(1);
  });
});
