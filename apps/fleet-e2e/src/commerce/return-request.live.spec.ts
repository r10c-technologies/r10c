import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  configValue,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  ordersOf,
  present,
  recordGuide,
  sellable,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * A buyer asks for a return and a courier brings it back, on the live fleet
 * ([ADR 0090](../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md)):
 * a delivered cash-on-delivery order, a request from the receipt's
 * capability, the vendor's acceptance by courier — a burst of accepts, one
 * return — the lab's courier collecting and delivering the parcel to the
 * store, and only then the money and the stock coming back.
 */
afterAll(closeMongo);

const ACCEPTS = Number(process.env['LIVE_RACE_CLICKS'] ?? 6);
const key = () => `"${randomBytes(16).toString('hex')}"`;

it('collects a requested return by courier, and refunds only once it reaches the store', async () => {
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
  expect((await recordGuide(orderId, bearer, 'G-RET-1')).status).toBe(200);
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
  const orders = (await mongo('order')).collection('product-order');
  await eventually(
    () => orders.findOne({ id: orderId }),
    order => order?.['status'] === 'fulfilled',
    {
      timeoutMs: (delaySeconds + 90) * 1000,
      what: 'the parcel to be delivered',
    },
  );

  // The buyer asks, by the receipt's capability alone.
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
  const again = await fetch(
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
  expect(((await again.json()) as { code: string }).code).toBe(
    'returnRequestOpen',
  );

  // The vendor accepts it by courier, many times at once: one return.
  const answers = await Promise.all(
    Array.from({ length: ACCEPTS }, () =>
      fetch(`${FLEET.order}/api/return-request/${request.data.id}/accept`, {
        method: 'POST',
        headers: {
          authorization: bearer,
          'content-type': 'application/json',
          'idempotency-key': key(),
        },
        body: JSON.stringify({ mode: 'pickup' }),
      }).then(async res => ({
        status: res.status,
        body: (await res.json()) as {
          code?: string;
          data?: { flowId?: string };
        },
      })),
    ),
  );
  const flows = answers.flatMap(answer =>
    answer.status === 202 ? [String(answer.body.data?.flowId)] : [],
  );
  expect(flows, JSON.stringify(answers)).toHaveLength(1);
  const [returnFlow] = flows;

  // Nothing comes back until the courier delivers the parcel to the store.
  const payments = (await mongo('payment')).collection('refund');
  expect(await payments.findOne({ orderId, cause: 'return' })).toBeNull();
  const received = await eventually(
    () =>
      mongo(`fulfilment_${HARDWARE.organizationId}`).then(db =>
        db
          .collection('shipping-order')
          .findOne({ orderId, direction: 'return' }),
      ),
    pickup => pickup?.['status'] === 'received',
    {
      timeoutMs: (2 * delaySeconds + 120) * 1000,
      what: 'the courier to bring the return to the store',
    },
  );
  expect(received?.['destination']).toMatchObject([
    { name: expect.any(String) },
  ]);
  expect(
    (await settled(String(returnFlow), { bearer }, { timeoutMs: 120_000 }))
      .state,
  ).toBe('completed');
  expect(await payments.findOne({ orderId, cause: 'return' })).toMatchObject({
    status: 'refunded',
  });
  expect(await orders.findOne({ id: orderId })).toMatchObject({
    status: 'returned',
    items: [{ returnedQuantity: 1, returningQuantity: 0 }],
  });
  // Three courier legs — delivery, pickup and receipt — each after the lab's
  // simulator delay.
}, 900_000);
