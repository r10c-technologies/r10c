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
  ProductOrderStoreTag,
} from '../../ports/product-order-store.js';
import { ReturnRequestStoreTag } from '../../ports/return-request-store.js';
import { makeInMemoryReturnRequestStore } from '../../testing/in-memory-return-request-store.js';
import { makeRecordingBuyerNotifier } from '../../testing/recording-buyer-notifier.js';
import { digestOf } from '../../values/cancel-capability.js';
import { checkoutContactOf } from '../../values/checkout-contact.js';
import { OrderItem } from '../../values/order-item.js';
import type { OrderScope } from '../../values/order-scope.js';
import { ReturnWindow } from '../product-return/product-return.uc.js';
import {
  ACCEPT_RETURN_REQUEST,
  acceptReturnRequest,
  DECLINE_RETURN_REQUEST,
  declineReturnRequest,
  requestReturnAsBuyer,
  withdrawReturnRequestAsBuyer,
} from './return-request.uc.js';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const DAY = 86_400_000;
const NONCE = 'nonce-1';
const VENDOR: OrderScope = { kind: 'vendor', organizationId: 'v-1' };

const anOrder = () =>
  Object.assign(new ProductOrder('buyer-1'), {
    id: 'ord-1',
    number: 'ABCD-EFGH',
    vendorId: 'v-1',
    groupId: 'g-1',
    paymentMethod: 'card',
    status: 'fulfilled',
    currency: 'GTQ',
    fulfilledAt: new Date(NOW.getTime() - 3 * DAY),
    items: [
      Object.assign(new OrderItem('lamp', 'Lámpara', 2, 1050, 'GTQ'), {
        saleUnit: 'UN',
        lineTotal: 2100,
        taxableBase: 1875,
        taxAmount: 225,
      }),
    ],
  }) as ProductOrder;

const aGroup = (contact = true) =>
  Object.assign(new CheckoutGroup(), {
    id: 'g-1',
    cancelDigest: digestOf(NONCE),
    receiptEndsAt: new Date(NOW.getTime() + 30 * DAY),
    locale: 'es',
    contact: contact
      ? [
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
        ]
      : [],
  });

interface World {
  readonly order?: ProductOrder | undefined;
  readonly group?: CheckoutGroup | undefined;
  readonly flowAnswers?: boolean;
}

const makeWorld = (options: World = {}) => {
  const requests = makeInMemoryReturnRequestStore();
  const notifier = makeRecordingBuyerNotifier();
  const started: { recipe: string; input: unknown; key: string }[] = [];
  const order = 'order' in options ? options.order : anOrder();
  const group = 'group' in options ? options.group : aGroup();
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
          group !== undefined && id === group.id ? group : undefined,
        ),
    } as never),
    Layer.succeed(ReturnRequestStoreTag, requests),
    Layer.succeed(BuyerNotifierTag, notifier),
    Layer.succeed(ReturnWindow, { days: 30 }),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input, key) => {
        started.push({ recipe, input, key });
        return options.flowAnswers === false
          ? undefined
          : acceptedAnswer('f-1');
      }),
    ),
  );
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | ProductOrderStoreTag
      | CheckoutGroupStoreTag
      | ReturnRequestStoreTag
      | BuyerNotifierTag
      | ReturnWindow
      | FlowStarterTag
    >,
  ) => Effect.runPromise(Effect.result(Effect.provide(effect, layer)));
  return { requests, notifier, started, run };
};

const ask = (
  world: ReturnType<typeof makeWorld>,
  extra: { nonce?: string; quantity?: number; note?: string } = {},
) =>
  world.run(
    requestReturnAsBuyer({
      orderId: 'ord-1',
      nonce: extra.nonce ?? NONCE,
      payload: {
        lines: [{ itemIndex: 0, quantity: extra.quantity ?? 1 }],
        reason: 'damaged',
        ...(extra.note === undefined ? {} : { note: extra.note }),
      },
      now: NOW,
    }),
  );

const idOf = (outcome: Awaited<ReturnType<typeof ask>>) =>
  outcome._tag === 'Success' ? String(outcome.success.id) : '';

const codeOf = (outcome: { _tag: string; failure?: unknown }) =>
  outcome._tag === 'Failure'
    ? (outcome.failure as { code: string }).code
    : 'success';

describe('a buyer asking for a return', () => {
  it('opens one request with their capability, the note trimmed', async () => {
    const world = makeWorld();

    const first = await ask(world, { note: '  llegó rayado ' });
    const second = await ask(world);

    expect(first._tag).toBe('Success');
    const stored = await Effect.runPromise(world.requests.get(idOf(first)));
    // Each line names the product as it was sold, for the seller to read.
    expect(
      stored?.lines.map(({ itemIndex, quantity, name }) => ({
        itemIndex,
        quantity,
        name,
      })),
    ).toEqual([
      { itemIndex: 0, quantity: 1, name: expect.stringMatching(/\S/) },
    ]);
    expect({
      orderNumber: stored?.orderNumber,
      vendorId: stored?.vendorId,
      groupId: stored?.groupId,
      note: stored?.note,
      status: stored?.status,
    }).toEqual({
      orderNumber: 'ABCD-EFGH',
      vendorId: 'v-1',
      groupId: 'g-1',
      note: 'llegó rayado',
      status: 'requested',
    });
    expect(codeOf(second)).toBe('returnRequestOpen');
  });

  it('keeps no note that says nothing', async () => {
    const world = makeWorld();
    const outcome = await ask(world, { note: '   ' });
    const stored = await Effect.runPromise(world.requests.get(idOf(outcome)));
    expect(stored?.note).toBeUndefined();
  });

  it('is refused without the capability, for an unknown order, or past what the order holds', async () => {
    expect(codeOf(await ask(makeWorld(), { nonce: 'wrong' }))).toBe(
      'cancelNotAuthorized',
    );
    expect(codeOf(await ask(makeWorld({ order: undefined })))).toBe(
      'cancelNotAuthorized',
    );
    expect(codeOf(await ask(makeWorld(), { quantity: 3 }))).toBe(
      'returnInvalid',
    );
  });

  it('withdraws an open request, and only once', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));
    const withdraw = (nonce = NONCE, requestId = id) =>
      world.run(withdrawReturnRequestAsBuyer({ requestId, nonce, now: NOW }));

    const refused = await withdraw('wrong');
    const unknown = await withdraw(NONCE, 'rq-9');
    const withdrawn = await withdraw();
    const again = await withdraw();

    expect(codeOf(refused)).toBe('cancelNotAuthorized');
    expect(codeOf(unknown)).toBe('cancelNotAuthorized');
    expect(
      withdrawn._tag === 'Success' ? withdrawn.success.status : undefined,
    ).toBe('withdrawn');
    expect(codeOf(again)).toBe('returnRequestDecided');
  });
});

describe('the vendor deciding', () => {
  const accept = (
    world: ReturnType<typeof makeWorld>,
    requestId: string,
    scope: OrderScope = VENDOR,
  ) =>
    world.run(
      acceptReturnRequest({
        requestId,
        scope,
        mode: 'pickup',
        recordedBy: 'staff-1',
        now: NOW,
      }),
    );

  it('accepts: starts the return keyed on the request, and mails the buyer', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world, { note: 'rayado' }));

    const accepted = await accept(world, id);

    expect(accepted._tag).toBe('Success');
    expect(world.started).toHaveLength(1);
    expect(world.started[0]).toMatchObject({
      recipe: 'return',
      key: `return-request:${id}`,
      input: {
        orderId: 'ord-1',
        requestId: id,
        mode: 'pickup',
        reason: 'damaged: rayado',
        amount: 1050,
      },
    });
    const stored = await Effect.runPromise(world.requests.get(id));
    expect([stored?.status, stored?.mode]).toEqual(['accepted', 'pickup']);
    // Named by the request, so a retried accept names the same return.
    expect(stored?.returnId).toBe(`request-${id}`);
    expect((world.started[0]?.input as { returnId: string }).returnId).toBe(
      stored?.returnId,
    );
    expect(world.notifier.sent.map(mail => [mail.to, mail.subject])).toEqual([
      ['ana@correo.com', 'Tu devolución del pedido ABCD-EFGH fue aceptada'],
    ]);
    expect(world.notifier.sent[0]?.text).toContain('mensajero');
  });

  it('puts the request back when the flow cannot be started', async () => {
    const world = makeWorld({ flowAnswers: false });
    const id = idOf(await ask(world));

    const accepted = await accept(world, id);

    expect(accepted._tag).toBe('Failure');
    expect((await Effect.runPromise(world.requests.get(id)))?.status).toBe(
      'requested',
    );
    expect(world.notifier.sent).toEqual([]);
  });

  it('refuses another vendor, a buyer, a decided request, and an order gone', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));

    expect(
      codeOf(
        await accept(world, id, { kind: 'vendor', organizationId: 'v-2' }),
      ),
    ).toBe('notFound');
    expect(
      codeOf(await accept(world, id, { kind: 'buyer', partyId: 'b-1' })),
    ).toBe('notFound');
    expect(codeOf(await accept(world, id, { kind: 'nothing' }))).toBe(
      'notFound',
    );
    await world.run(
      withdrawReturnRequestAsBuyer({ requestId: id, nonce: NONCE, now: NOW }),
    );
    expect(codeOf(await accept(world, id))).toBe('returnRequestDecided');

    const gone = makeWorld();
    const goneId = idOf(await ask(gone));
    const orphan = makeWorld({ order: undefined });
    await Effect.runPromise(
      orphan.requests.open(
        (await Effect.runPromise(gone.requests.get(goneId)))!,
      ),
    );
    expect(codeOf(await accept(orphan, goneId))).toBe('notFound');
  });

  it('loses a race to the other decision', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));
    const decide = world.requests.decide;
    // Another person declines between this read and this write.
    Object.assign(world.requests, {
      decide: (requestId: string, decision: never) =>
        Effect.flatMap(decide(requestId, { status: 'declined', at: NOW }), () =>
          decide(requestId, decision),
        ),
    });

    expect(codeOf(await accept(world, id))).toBe('returnRequestDecided');
    expect(
      codeOf(
        await world.run(
          declineReturnRequest({
            requestId: id,
            scope: VENDOR,
            reason: '',
            now: NOW,
          }),
        ),
      ),
    ).toBe('returnRequestDecided');
  });

  it('loses a decline to an accept made a moment before', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));
    const decide = world.requests.decide;
    Object.assign(world.requests, {
      decide: (requestId: string, decision: never) =>
        Effect.flatMap(
          decide(requestId, { status: 'accepted', at: NOW, mode: 'counter' }),
          () => decide(requestId, decision),
        ),
    });

    const declined = await world.run(
      declineReturnRequest({
        requestId: id,
        scope: VENDOR,
        reason: 'x',
        now: NOW,
      }),
    );

    expect(codeOf(declined)).toBe('returnRequestDecided');
  });

  it('accepts over the counter for a group no longer on file, mailing nobody', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));
    const asked = makeWorld({ group: undefined });
    await Effect.runPromise(
      asked.requests.open((await Effect.runPromise(world.requests.get(id)))!),
    );

    const accepted = await asked.run(
      acceptReturnRequest({
        requestId: id,
        scope: VENDOR,
        mode: 'counter',
        recordedBy: 'staff-1',
        now: NOW,
      }),
    );

    expect(accepted._tag).toBe('Success');
    expect(asked.started[0]?.input).toMatchObject({ mode: 'counter' });
    expect(asked.notifier.sent).toEqual([]);
  });

  it('declines with a reason, and tells the buyer why', async () => {
    const world = makeWorld();
    const id = idOf(await ask(world));

    const declined = await world.run(
      declineReturnRequest({
        requestId: id,
        scope: { kind: 'unscoped' },
        reason: ' Usado ',
        now: NOW,
      }),
    );

    expect(
      declined._tag === 'Success'
        ? [declined.success.status, declined.success.declineReason]
        : [],
    ).toEqual(['declined', 'Usado']);
    expect(world.notifier.sent[0]?.subject).toBe(
      'Tu devolución del pedido ABCD-EFGH no fue aceptada',
    );
    expect(world.notifier.sent[0]?.text).toContain('Motivo: Usado');
  });

  it('declines with no reason, and a mail that fails or has nowhere to go changes nothing', async () => {
    const failing = makeWorld();
    failing.notifier.failNext = 1;
    const id = idOf(await ask(failing));
    const declined = await failing.run(
      declineReturnRequest({
        requestId: id,
        scope: VENDOR,
        reason: ' ',
        now: NOW,
      }),
    );
    expect(
      declined._tag === 'Success' ? declined.success.declineReason : 'x',
    ).toBeUndefined();
    expect(failing.notifier.sent).toEqual([]);

    const noContact = makeWorld({ group: aGroup(false) });
    const other = idOf(await ask(noContact));
    expect(
      (
        await noContact.run(
          declineReturnRequest({
            requestId: other,
            scope: VENDOR,
            reason: 'no',
            now: NOW,
          }),
        )
      )._tag,
    ).toBe('Success');
    expect(noContact.notifier.sent).toEqual([]);
  });

  it('derives its permissions from the verbs', () => {
    expect([ACCEPT_RETURN_REQUEST, DECLINE_RETURN_REQUEST]).toEqual([
      'order-management:return-request:accept',
      'order-management:return-request:decline',
    ]);
  });
});
