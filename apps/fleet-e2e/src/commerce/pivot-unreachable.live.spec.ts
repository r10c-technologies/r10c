import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  deliveredOrder,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  ordersOf,
  sellable,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';
import { kill, listening, restart } from '../support/processes';

/**
 * A flow whose pivot cannot be reached undoes every step before it (#824,
 * entifix ADR 0016 grammar 5). A participant that refuses a connection was
 * never sent the call, so its step cannot have landed: nothing is in doubt,
 * and the flow compensates rather than stopping `failed` with a claim, a hold
 * or an order left behind. One case per flow whose pivot is another slice's
 * route: the checkout's capture, the cancellation's refund, and a pickup
 * return's courier.
 */
const PAYMENT_PORT = 3106;
const PAYMENT_ENTRY = 'apps/payment-service/dist/main.js';
const FULFILMENT_PORT = 3110;
const FULFILMENT_ENTRY = 'apps/fulfilment-service/dist/main.js';

const key = () => `"${randomBytes(16).toString('hex')}"`;

afterAll(async () => {
  // Hand the fleet back whole, whatever the spec did.
  if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  if (!listening(FULFILMENT_PORT))
    await restart(FULFILMENT_ENTRY, FULFILMENT_PORT);
  await closeMongo();
});

/** Runs `body` with the service on `port` down, and brings it back. */
const without = async <A>(
  port: number,
  entry: string,
  body: () => Promise<A>,
): Promise<A> => {
  await kill(port, 'SIGTERM');
  try {
    return await body();
  } finally {
    if (!listening(port)) await restart(entry, port);
  }
};

const stockOf = async (offeringId: string) =>
  (await mongo(`stock_${HARDWARE.organizationId}`))
    .collection('stock-item')
    .findOne({ offeringId });

it('undoes a checkout whose capture cannot be reached: no order, no hold', async () => {
  const offering = await sellable(HARDWARE.organizationId, 1);
  const before = await stockOf(offering.offeringId);

  const { ended, groupId } = await without(
    PAYMENT_PORT,
    PAYMENT_ENTRY,
    async () => {
      const checkout = await startCheckout([
        {
          vendorId: HARDWARE.organizationId,
          paymentMethod: 'card',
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
      return {
        groupId: checkout.flowId,
        ended: await settled(
          checkout.flowId,
          { capability: checkout.capability },
          { timeoutMs: 180_000 },
        ),
      };
    },
  );

  expect(ended.state).toBe('compensated');
  expect(await ordersOf(groupId)).toHaveLength(0);
  const after = await stockOf(offering.offeringId);
  expect({ onHand: after?.['onHand'], reserved: after?.['reserved'] }).toEqual({
    onHand: before?.['onHand'],
    reserved: before?.['reserved'],
  });
});

it('undoes a cancellation whose refund cannot be reached: the order and its parcel as they were', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const offering = await sellable(HARDWARE.organizationId, 1);
  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'card',
      lines: [
        {
          offeringId: offering.offeringId,
          quantity: 1,
          amount: offering.amount,
        },
      ],
    },
  ]);
  expect(
    (await settled(checkout.flowId, { capability: checkout.capability })).state,
  ).toBe('completed');
  const orderId = String((await ordersOf(checkout.flowId))[0]?.['id']);
  const orders = (await mongo('order')).collection('product-order');
  const shipments = (
    await mongo(`fulfilment_${HARDWARE.organizationId}`)
  ).collection('shipping-order');
  // Paid and announced: the order moves past `placed` off the bus.
  const paid = await eventually(
    () => orders.findOne({ id: orderId }),
    order => order?.['status'] === 'confirmed',
    { timeoutMs: 60_000, what: 'the order to be confirmed' },
  );
  const parcel = await shipments.findOne({ id: orderId });

  const ended = await without(PAYMENT_PORT, PAYMENT_ENTRY, async () => {
    const cancelled = await fetch(
      `${FLEET.order}/api/product-order/${orderId}/cancel`,
      {
        method: 'POST',
        headers: { authorization: bearer, 'content-type': 'application/json' },
        body: '{}',
      },
    );
    const answer = (await cancelled.json()) as { data: { flowId: string } };
    expect(cancelled.status, JSON.stringify(answer)).toBe(202);
    return settled(answer.data.flowId, { bearer }, { timeoutMs: 180_000 });
  });

  expect(ended.state).toBe('compensated');
  expect((await orders.findOne({ id: orderId }))?.['status']).toBe(
    paid?.['status'],
  );
  expect((await shipments.findOne({ id: orderId }))?.['status']).toBe(
    parcel?.['status'],
  );
});

it('undoes a pickup whose courier cannot be sent: the claim released, the order as it was', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const { orderId, capability } = await deliveredOrder(bearer);
  const asked = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/buyer-return-request`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cancelNonce: capability.nonce,
        lines: [{ itemIndex: 0, quantity: 1 }],
        reason: 'damaged',
      }),
    },
  );
  const request = (await asked.json()) as { data: { id: string } };
  expect(asked.status, JSON.stringify(request)).toBe(200);

  const ended = await without(FULFILMENT_PORT, FULFILMENT_ENTRY, async () => {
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
    return settled(acceptance.data.flowId, { bearer }, { timeoutMs: 180_000 });
  });

  expect(ended.state).toBe('compensated');
  expect(
    await (
      await mongo('order')
    )
      .collection('product-order')
      .findOne({ id: orderId }),
  ).toMatchObject({
    status: 'fulfilled',
    items: [{ returnedQuantity: 0, returningQuantity: 0 }],
  });
  expect(
    await (
      await mongo('order')
    )
      .collection('product-return')
      .findOne({ orderId }),
  ).toMatchObject({ status: 'released' });
});
