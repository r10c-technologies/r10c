import {
  type EntityApiContext,
  IdempotencyKeyTag,
  OrganizationIdTag,
} from '@entifix/business';
import { makeEntityEnvelope } from '@entifix/core';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import {
  acceptedAnswer,
  makeScriptedFlowStarter,
} from '@r10c/business-ts-flow-contracts/testing';
import {
  CouriersTag,
  ShippingLine,
  ShippingOrder,
  ShippingOrderStoreTag,
} from '@r10c/business-ts-shipping-order-management';
import { makeInMemoryShippingOrderStore } from '@r10c/business-ts-shipping-order-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  courierEndpoints,
  shippingOrderApi,
  shippingOrderEndpoints,
} from './shipping-order-api.js';

const context: EntityApiContext = {
  organizationId: 'acme',
  links: {
    record: id => [{ rel: 'self', href: `/api/x/${String(id)}` }],
    collection: () => [],
  },
};

type R =
  ShippingOrderStoreTag | OrganizationIdTag | FlowStarterTag | CouriersTag;

const COURIERS = [{ key: 'other', name: 'Other', trackingUrlTemplate: '' }];

/** One store per case, every request bound to `acme`, every flow start kept. */
const world = () => {
  const started: Array<{ recipe: string; input: unknown }> = [];
  const store = makeInMemoryShippingOrderStore();
  const layer = Layer.mergeAll(
    Layer.succeed(ShippingOrderStoreTag, store),
    Layer.succeed(OrganizationIdTag, 'acme'),
    Layer.succeed(CouriersTag, COURIERS),
    Layer.succeed(
      FlowStarterTag,
      makeScriptedFlowStarter((recipe, input) => {
        started.push({ recipe, input });
        return acceptedAnswer(`flow-${String(started.length)}`);
      }),
    ),
  );
  return {
    started,
    statusOf: async (id: string) =>
      (await Effect.runPromise(store.get('acme', id)))?.status,
    run: <A, E>(effect: Effect.Effect<A, E, R>) =>
      Effect.runPromise(Effect.provide(effect, layer)) as Promise<{
        data: { id: string; status: string };
      }>,
    refusal: <A, E>(effect: Effect.Effect<A, E, R>) =>
      Effect.runPromise(Effect.flip(Effect.provide(effect, layer))) as Promise<{
        code: string;
      }>,
  };
};

const [open, hold, release, withdrawal, dispatchStep, pickup] =
  shippingOrderEndpoints;
const [dispatch, guide, delivery, refusal, returned, pickedUp, received] =
  shippingOrderApi.options.useCases;
const [couriers] = courierEndpoints;

/** The dispatch verb over a selection, as the shell would call it. */
const dispatchSelected = (payload: object) =>
  (dispatch.bulk?.({ payload } as never) ??
    Effect.die('no bulk')) as Effect.Effect<unknown, unknown, R>;

const at = (endpoint: { handler: (input: never) => unknown }, input: object) =>
  endpoint.handler(input as never) as Effect.Effect<unknown, unknown, R>;

const verb = (
  endpoint: { handler: (request: never, context: never) => unknown },
  id: string,
) =>
  endpoint.handler(
    { params: { id } } as never,
    context as never,
  ) as Effect.Effect<unknown, unknown, R>;

/** A flow step's body: the record's members, flat — an envelope's `data`. */
const flatOf = (...args: Parameters<typeof makeEntityEnvelope>) =>
  (makeEntityEnvelope(...args) as unknown as { data: Record<string, unknown> })
    .data;

/** Who receives the parcel and where, as the checkout states it. */
const DESTINATION = {
  name: 'Ana López',
  phone: '5555-1234',
  destination: {
    departamento: '01',
    municipio: '0108',
    zona: 4,
    addressLine: '5a avenida 12-34',
  },
};

const shipment = (
  extra: Partial<ShippingOrder> = {},
  destination: unknown = DESTINATION,
) => ({
  ...flatOf(
    ShippingOrder,
    Object.assign(new ShippingOrder(), {
      orderId: 'order-1',
      orderNumber: '7KQ4-M2XD',
      groupId: 'group-1',
      paymentMethod: 'cod',
      amountDue: 2500,
      currency: 'GTQ',
      lines: [new ShippingLine('o-1', 'Lámpara Aurora', 2)],
      ...extra,
    }),
  ),
  destination,
});

/** The guide verb on one shipment, with what the vendor typed. */
const guideFor = (id: string, payload: object) =>
  guide.handler({ params: { id }, payload } as never) as Effect.Effect<
    unknown,
    unknown,
    R
  >;

/**
 * A shipment opened awaiting dispatch for one order, labelled with its guide
 * unless asked not to, its id answered.
 */
const opened = async (
  w: ReturnType<typeof world>,
  orderId = 'order-1',
  labelled = true,
) => {
  const id = (await w.run(at(open, { payload: shipment({ orderId }) }))).data
    .id;
  if (labelled) {
    await w.run(guideFor(id, { courierKey: 'other', trackingNumber: 'G-1' }));
  }
  return id;
};

describe('the declarations', () => {
  it('read a vendor’s own shipments behind their organization, and move them by crossing', () => {
    expect(shippingOrderApi.options.guard).toEqual({ kind: 'organization' });
    expect(dispatchStep.descriptor.guard).toEqual({
      kind: 'crossing',
      permission: 'shipping-order-management:shipping-order:dispatch-step',
      organization: true,
    });
    expect(release.descriptor.guard).toMatchObject({
      permission: 'shipping-order-management:shipping-order:hold',
    });
  });
});

describe('the flow’s steps', () => {
  it('opens a shipment awaiting dispatch, once per key', async () => {
    const w = world();

    const first = await w.run(
      Effect.provideService(
        at(open, { payload: shipment() }),
        IdempotencyKeyTag,
        'k-1',
      ),
    );
    const again = await w.run(
      Effect.provideService(
        at(open, { payload: shipment() }),
        IdempotencyKeyTag,
        'k-1',
      ),
    );

    expect(first.data.status).toBe('awaiting-dispatch');
    // One shipment per vendor order, under the order's own id.
    expect(first.data.id).toBe('order-1');
    // The courier's copy: the number, who receives it and where, no email.
    const stored = first.data as unknown as Record<string, unknown>;
    expect(stored['orderNumber']).toBe('7KQ4-M2XD');
    expect(stored['destination']).toEqual([
      expect.objectContaining({
        name: 'Ana López',
        phone: '+50255551234',
        municipio: '0108',
        addressLine: '5a avenida 12-34',
      }),
    ]);
    expect(again.data.id).toBe(first.data.id);
  });

  it('refuses a shipment with no order, no number, no lines or nowhere to go', async () => {
    const w = world();

    const orderless = await w.refusal(
      at(open, { payload: shipment({ orderId: '' }) }),
    );
    const empty = await w.refusal(
      at(open, { payload: shipment({ lines: [] }) }),
    );
    const unnumbered = await w.refusal(
      at(open, { payload: shipment({ orderNumber: '' }) }),
    );
    const nowhere = await w.refusal(
      at(open, { payload: shipment({}, { name: 'Ana', phone: '1' }) }),
    );

    expect([orderless.code, empty.code, unnumbered.code, nowhere.code]).toEqual(
      ['invalidBody', 'invalidBody', 'invalidBody', 'invalid'],
    );
  });

  it('holds, releases, withdraws, and refuses a dispatch on what was withdrawn', async () => {
    const w = world();
    const id = await opened(w);

    const held = await w.run(at(hold, { params: { id } }));
    const released = await w.run(at(release, { params: { id } }));
    const withdrawn = await w.run(at(withdrawal, { params: { id } }));
    const late = await w.refusal(at(dispatchStep, { params: { id } }));

    expect(
      [held, released, withdrawn].map(answer => answer.data.status),
    ).toEqual(['held', 'awaiting-dispatch', 'withdrawn']);
    expect(late.code).toBe('shippingOrderNotTransitionable');
  });
});

describe('a return’s pickup', () => {
  const PICKUP = {
    shippingOrderId: 'return-r-1',
    orderId: 'order-1',
    returnId: 'r-1',
    lines: [{ offeringId: 'o-1', name: 'Lámpara', unit: 'UN', quantity: 1 }],
  };

  it('opens a courier to where the order went, which the vendor records collected and received', async () => {
    const w = world();
    await opened(w);

    const answer = await w.run(
      Effect.provideService(
        at(pickup, { payload: PICKUP }),
        IdempotencyKeyTag,
        'p-1',
      ),
    );
    const collected = await w.run(verb(pickedUp, 'return-r-1'));
    const back = await w.run(verb(received, 'return-r-1'));

    expect(answer.data).toMatchObject({
      id: 'return-r-1',
      status: 'awaiting-pickup',
      direction: 'return',
    });
    expect([collected, back].map(one => one.data.status)).toEqual([
      'picked-up',
      'received',
    ]);
    expect(pickup.descriptor.guard).toMatchObject({
      permission: 'shipping-order-management:shipping-order:open-pickup',
    });
  });

  it('refuses a pickup it cannot read, and one for an order that never shipped', async () => {
    const w = world();

    expect(
      (await w.refusal(at(pickup, { payload: { ...PICKUP, lines: [] } }))).code,
    ).toBe('invalidBody');
    expect((await w.refusal(at(pickup, { payload: PICKUP }))).code).toBe(
      'notFound',
    );
  });

  it('opens a checkout’s shipment as a delivery, whatever the flow said', async () => {
    const w = world();
    const answer = await w.run(
      at(open, { payload: shipment({ direction: 'return', returnId: 'x' }) }),
    );
    expect(answer.data).toMatchObject({
      status: 'awaiting-dispatch',
      direction: 'outbound',
    });
    expect(answer.data).not.toHaveProperty('returnId');
  });
});

describe('the vendor’s verbs', () => {
  it('dispatch by starting the delivery flow, and answer the flow to follow', async () => {
    const w = world();
    const id = await opened(w);

    const answer = (await w.run(verb(dispatch, id))) as unknown as {
      meta: { type: string };
      data: { flowId: string };
    };

    expect(answer.meta.type).toBe('flowAccepted');
    expect(answer.data.flowId).toBe('flow-1');
    expect(w.started).toEqual([
      {
        recipe: 'delivery',
        input: expect.objectContaining({
          shippingOrderId: id,
          vendorId: 'acme',
        }),
      },
    ]);
    // The flow's pivot dispatches it; the verb itself moves nothing.
    expect(await w.statusOf(id)).toBe('awaiting-dispatch');
  });

  it('record what the courier reported, once the flow dispatched the parcel', async () => {
    const w = world();
    const delivered = await opened(w);
    const refused = await opened(w, 'order-2');

    await w.run(at(dispatchStep, { params: { id: delivered } }));
    await w.run(at(dispatchStep, { params: { id: refused } }));
    const done = await w.run(verb(delivery, delivered));
    const no = await w.run(verb(refusal, refused));
    const back = await w.run(verb(returned, refused));

    expect([done, no, back].map(answer => answer.data.status)).toEqual([
      'delivered',
      'refused',
      'returned',
    ]);
    // A delivered parcel is the delivery flow's end, and comes back as no
    // return of this one.
    expect((await w.refusal(verb(returned, delivered))).code).toBe(
      'shippingOrderNotTransitionable',
    );
  });

  it('dispatch a selection, one flow per shipment and one outcome per row', async () => {
    const w = world();
    const first = await opened(w);
    const held = await opened(w, 'order-2');
    await w.run(at(hold, { params: { id: held } }));

    const answer = (await w.run(
      dispatchSelected({ selection: { mode: 'ids', ids: [first, held] } }),
    )) as unknown as { meta: { type: string }; data: unknown };

    expect(answer.meta.type).toBe('bulkOutcome');
    expect(answer.data).toEqual([
      { id: first, ok: true },
      { id: held, ok: false, code: 'shippingOrderNotTransitionable' },
    ]);
    expect(w.started).toHaveLength(1);
  });

  it('refuses a bulk dispatch that names no selection', async () => {
    const w = world();

    expect((await w.refusal(dispatchSelected({}))).code).toBe('invalidBody');
  });

  it('record a guide, checked against the couriers, and refuse a dispatch without one', async () => {
    const w = world();
    const bare = await opened(w, 'order-3', false);

    expect((await w.refusal(verb(dispatch, bare))).code).toBe('guideMissing');
    expect(
      (
        await w.refusal(
          guideFor(bare, { courierKey: 'x', trackingNumber: 'G' }),
        )
      ).code,
    ).toBe('invalidGuide');
    const labelled = (await w.run(
      guideFor(bare, {
        courierKey: 'other',
        trackingNumber: 'G-9',
        courierName: 'Mensajería',
      }),
    )) as unknown as { data: Record<string, unknown> };
    expect(labelled.data).toMatchObject({
      courierName: 'Mensajería',
      trackingNumber: 'G-9',
    });
    // The pivot answers the guide, which the flow tells the order.
    const dispatched = (await w.run(
      at(dispatchStep, { params: { id: bare } }),
    )) as unknown as { data: Record<string, unknown> };
    expect(dispatched.data).toMatchObject({
      status: 'dispatched',
      courierName: 'Mensajería',
      trackingNumber: 'G-9',
      trackingUrl: '',
    });
  });

  it('serve the courier dictionary behind the shipment read grant', async () => {
    const w = world();

    expect(couriers.descriptor.guard).toEqual({
      kind: 'permission',
      permission: 'shipping-order-management:shipping-order:read',
    });
    expect(await w.run(at(couriers, {}))).toEqual({ items: COURIERS });
  });

  it('answers a shipment that is not the caller’s as not found', async () => {
    const w = world();

    expect((await w.refusal(verb(dispatch, 'nope'))).code).toBe('notFound');
  });
});
