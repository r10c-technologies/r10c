import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  configValue,
  eventually,
  FLEET,
  flowStatus,
  HARDWARE,
  mongo,
  ordersOf,
  present,
  recordGuide,
  sellable,
  settled,
  sleep,
  startCheckout,
  vendorBearer,
} from '../support/lab';
import { kill, listening, restart } from '../support/processes';

/**
 * payment-service dies while a courier brings a return back
 * ([ADR 0090](../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) §5).
 * The pickup is the return's pivot, so once the courier is sent nothing may
 * be undone. A refund that cannot reach payment-service when the parcel
 * arrives rolls forward on a durable clock
 * ([ADR 0067](../../../../docs/adr/0067-a-breaker-and-bulkhead-per-participant.md)):
 * back inside the step's bound, it lands exactly once; away past it, the flow
 * strands for a person — and says so, rather than reading `suspended` for ever.
 */
const PAYMENT_PORT = 3106;
const PAYMENT_ENTRY = 'apps/payment-service/dist/main.js';

const key = () => `"${randomBytes(16).toString('hex')}"`;

afterAll(async () => {
  // Hand the fleet back whole, whatever the spec did.
  if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  await closeMongo();
});

/** How long the coordinator keeps dispatching a refund that cannot land. */
const refundBoundMs = async () =>
  Number(
    await configValue(
      'transaction-service',
      'breaker',
      'payment-service.stepBoundMs',
    ),
  );

/**
 * A delivered cash-on-delivery order whose buyer asked for a return and whose
 * vendor sent a courier for it: the return flow, parked on the pickup past its
 * pivot.
 */
const pickedUp = async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const offering = await sellable(HARDWARE.organizationId, 1);
  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'cod',
      lines: [
        {
          offeringId: offering.offeringId,
          quantity: 1,
          amount: offering.amount,
        },
      ],
    },
  ]);
  expect(checkout.status).toBe(202);
  expect(
    (await settled(checkout.flowId, { capability: checkout.capability })).state,
  ).toBe('completed');
  const orderId = String(
    present((await ordersOf(checkout.flowId))[0], 'the order')['id'],
  );

  // Delivered by the lab's courier.
  expect((await recordGuide(orderId, bearer, 'G-CHAOS-1')).status).toBe(200);
  const dispatched = await fetch(
    `${FLEET.fulfilment}/api/shipping-order/${orderId}/dispatch`,
    {
      method: 'POST',
      headers: { authorization: bearer, 'content-type': 'application/json' },
      body: '{}',
    },
  );
  expect(dispatched.status).toBe(202);
  const delaySeconds = Number(
    await configValue(
      'fulfilment-service',
      'fulfilment',
      'courierSimulatorDelaySeconds',
    ),
  );
  await eventually(
    async () =>
      (await mongo('order'))
        .collection('product-order')
        .findOne({ id: orderId }),
    order => order?.['status'] === 'fulfilled',
    {
      timeoutMs: (delaySeconds + 90) * 1000,
      what: 'the parcel to be delivered',
    },
  );

  // The buyer asks; the vendor sends a courier.
  const asked = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/buyer-return-request`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cancelNonce: checkout.capability.nonce,
        lines: [{ itemIndex: 0, quantity: 1 }],
        reason: 'damaged',
      }),
    },
  );
  const request = (await asked.json()) as { data: { id: string } };
  expect(asked.status, JSON.stringify(request)).toBe(200);
  const accepted = await fetch(
    `${FLEET.order}/api/return-request/${request.data.id}/accept`,
    {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({ mode: 'pickup' }),
    },
  );
  const acceptance = (await accepted.json()) as { data: { flowId: string } };
  expect(accepted.status, JSON.stringify(acceptance)).toBe(202);
  const shipments = (
    await mongo(`fulfilment_${HARDWARE.organizationId}`)
  ).collection('shipping-order');
  await eventually(
    () => shipments.findOne({ orderId, direction: 'return' }),
    pickup => pickup?.['status'] === 'awaiting-pickup',
    { timeoutMs: 60_000, what: 'the pickup to be opened' },
  );
  return {
    bearer,
    orderId,
    requestId: request.data.id,
    flowId: acceptance.data.flowId,
    /** Waits for the courier to bring the parcel to the store. */
    received: () =>
      eventually(
        () => shipments.findOne({ orderId, direction: 'return' }),
        pickup => pickup?.['status'] === 'received',
        {
          timeoutMs: (2 * delaySeconds + 120) * 1000,
          what: 'the courier to bring the return to the store',
        },
      ),
  };
};

/** The refunds made for a return of `orderId`. */
const refundsOf = async (orderId: string) =>
  (await mongo('payment'))
    .collection('refund')
    .countDocuments({ orderId, cause: 'return', status: 'refunded' });

it('refunds a collected return exactly once when payment-service comes back inside the bound', async () => {
  const pickup = await pickedUp();
  // The courier is out, past the pivot, and payment-service dies.
  await kill(PAYMENT_PORT, 'SIGTERM');
  try {
    await pickup.received();
    // The refund is due now and cannot be made; back well inside its bound.
    await sleep((await refundBoundMs()) / 4);
  } finally {
    if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  }

  expect(
    (
      await settled(
        pickup.flowId,
        { bearer: pickup.bearer },
        { timeoutMs: 240_000 },
      )
    ).state,
  ).toBe('completed');

  // Exactly once: one refund, one movement back, one settled return.
  expect(await refundsOf(pickup.orderId)).toBe(1);
  expect(
    await (
      await mongo(`stock_${HARDWARE.organizationId}`)
    )
      .collection('stock-movement')
      .countDocuments({ reason: 'return', causeId: pickup.orderId }),
  ).toBe(1);
  const order = await mongo('order');
  expect(
    await order
      .collection('product-return')
      .find({ orderId: pickup.orderId })
      .toArray(),
  ).toMatchObject([{ status: 'settled' }]);
  expect(
    await order.collection('return-request').findOne({ id: pickup.requestId }),
  ).toMatchObject({ status: 'accepted', mode: 'pickup' });
  expect(
    await order.collection('product-order').findOne({ id: pickup.orderId }),
  ).toMatchObject({
    status: 'returned',
    items: [{ returnedQuantity: 1, returningQuantity: 0 }],
  });
}, 900_000);

it('strands a collected return whose refund stays down past its bound, and says so', async () => {
  const pickup = await pickedUp();
  await kill(PAYMENT_PORT, 'SIGTERM');
  try {
    await pickup.received();
    // Down past every dispatch the bound allows: the flow strands, and the
    // stream's read of it says `stranded` — never the `suspended` it was.
    const stranded = await eventually(
      () => flowStatus(pickup.flowId, { bearer: pickup.bearer }),
      status => status?.state === 'stranded',
      {
        timeoutMs: (await refundBoundMs()) + 120_000,
        what: 'the return to strand',
      },
    );
    expect(stranded).toMatchObject({
      step: `${HARDWARE.organizationId}/cod:payment.refund-after-delivery`,
    });
    // Down, or refused by the breaker that opened on it: either way waiting
    // was all that could be done.
    expect(['unavailable', 'overloaded']).toContain(stranded?.failure?.code);
  } finally {
    if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  }
  // Nothing went back on its own: a person decides.
  expect(await refundsOf(pickup.orderId)).toBe(0);
}, 900_000);
