import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  ordersOf,
  present,
  settled,
  vendorBearer,
} from '../support/lab';
import { kill, listening, restart } from '../support/processes';

/**
 * Returns after the sale, on the live fleet
 * ([ADR 0089](../../../../docs/adr/0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md)):
 * a counter sale's goods brought back in part, its money refunded, its stock
 * on the shelf, its commission reversed and its credit note issued; a sale on
 * account credited back on the customer's account; a burst of returns on one
 * line that never returns more than was sold; and a return whose refund
 * cannot be made, released whole.
 */
afterAll(closeMongo);

const CUSTOMER = 'customer-constructora-sol';
const CHANNEL = 'sales-channel-counter';
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
/** Two metres, in the metre's scale; one metre is half of it. */
const TWO_METRES = 2000;
const ONE_METRE = 1000;

const STOCK_DB = `stock_${HARDWARE.organizationId}`;
const PAYMENT_PORT = 3106;
const PAYMENT_ENTRY = 'apps/payment-service/dist/main.js';

const key = () => `"${randomBytes(16).toString('hex')}"`;
const bearer = () => vendorBearer(HARDWARE.organizationId);

const finished = async (flowId: string, timeoutMs = 90_000) =>
  settled(flowId, { bearer: await bearer() }, { timeoutMs });

/** What of the cable is on the shelf and not held. */
const cableAvailable = async () => {
  const stock = (await mongo(STOCK_DB)).collection('stock-item');
  const item = present(
    (await stock.findOne({ offeringId: CABLE })) ?? undefined,
    'the cable’s stock',
  );
  return Number(item['onHand']) - Number(item['reserved']);
};

/** A counter sale of two metres of cable, completed; its one order. */
const sold = async (paymentMethod: 'cash' | 'account') => {
  const res = await fetch(`${FLEET.sales}/api/sales-channel/${CHANNEL}/sell`, {
    method: 'POST',
    headers: {
      authorization: await bearer(),
      'content-type': 'application/json',
      'idempotency-key': key(),
    },
    body: JSON.stringify({
      paymentMethod,
      ...(paymentMethod === 'account' ? { customerId: CUSTOMER } : {}),
      lines: [{ offeringId: CABLE, quantity: TWO_METRES }],
    }),
  });
  const body = (await res.json()) as { data?: { flowId?: string } };
  expect(res.status, JSON.stringify(body)).toBe(202);
  const flowId = present(body.data?.flowId, 'the sale’s flow');
  expect((await finished(flowId)).state).toBe('completed');
  const [order] = await ordersOf(flowId);
  return present(order, 'the sale’s order');
};

/** The vendor's `return` verb on one order: the response, as sent. */
const returnOf = async (orderId: string, quantity: number) =>
  fetch(`${FLEET.order}/api/product-order/${orderId}/return`, {
    method: 'POST',
    headers: {
      authorization: await bearer(),
      'content-type': 'application/json',
      'idempotency-key': key(),
    },
    body: JSON.stringify({
      lines: [{ itemIndex: 0, quantity }],
      reason: 'Prueba en vivo',
    }),
  });

const flowOf = async (response: Response) => {
  const body = (await response.json()) as { data?: { flowId?: string } };
  expect(response.status, JSON.stringify(body)).toBe(202);
  return present(body.data?.flowId, 'the return’s flow');
};

const orderNamed = async (orderId: string) => {
  const orders = (await mongo('order')).collection('product-order');
  return present(
    (await orders.findOne({ id: orderId })) ?? undefined,
    'the order',
  );
};

it('takes part of a counter sale back: refunds its share, restocks, reverses its commission and credits a note', async () => {
  const order = await sold('cash');
  const orderId = String(order['id']);
  const shelf = await cableAvailable();

  const flowId = await flowOf(await returnOf(orderId, ONE_METRE));
  expect((await finished(flowId)).state).toBe('completed');

  const after = await orderNamed(orderId);
  const half = Math.floor(Number(order['totalAmount']) / 2);
  expect(after).toMatchObject({
    status: 'partially-returned',
    returnedAmount: half,
    items: [{ returnedQuantity: ONE_METRE, returningQuantity: 0 }],
  });
  expect(await cableAvailable()).toBe(shelf + ONE_METRE);

  const refund = await (
    await mongo('payment')
  )
    .collection('refund')
    .findOne({ orderId, cause: 'return' });
  expect(refund).toMatchObject({ amount: half, status: 'refunded' });

  await eventually(
    async () =>
      (await mongo('settlement'))
        .collection('commission-entry')
        .findOne({ orderId, kind: 'reversal', returnId: { $exists: true } }),
    found => found !== null,
    { what: 'the return’s commission reversal' },
  );
  await eventually(
    async () =>
      (await mongo('order'))
        .collection('product-return')
        .findOne({ orderId, status: 'settled' }),
    found => typeof found?.['fiscalAuthorization'] === 'string',
    { timeoutMs: 90_000, what: 'the return’s credit note' },
  );
});

it('credits a sale on account back on the customer’s account', async () => {
  const order = await sold('account');
  const orderId = String(order['id']);

  const flowId = await flowOf(await returnOf(orderId, TWO_METRES));
  expect((await finished(flowId)).state).toBe('completed');

  expect(await orderNamed(orderId)).toMatchObject({ status: 'returned' });
  const credit = await (
    await mongo(`sales_${HARDWARE.organizationId}`)
  )
    .collection('account-movement')
    .findOne({ orderId, kind: 'return-credit' });
  expect(credit).toMatchObject({ amount: -Number(order['totalAmount']) });
});

it('lets a burst of returns on one line return it once', async () => {
  const order = await sold('cash');
  const orderId = String(order['id']);

  // Eight tills take the whole line back at once: each prices it against
  // nothing returned yet, so the first claim moves the line and the rest are
  // stale (ADR 0089 §2).
  const flows = await Promise.all(
    Array.from({ length: 8 }, async () =>
      flowOf(await returnOf(orderId, TWO_METRES)),
    ),
  );
  const ends = await Promise.all(flows.map(flowId => finished(flowId)));

  expect(ends.filter(end => end.state === 'completed')).toHaveLength(1);
  // The rest are refused at their claim, the first step, so nothing ran
  // before it and each ends having left nothing behind.
  expect(ends.filter(end => end.state === 'compensated')).toHaveLength(7);
  expect(await orderNamed(orderId)).toMatchObject({
    status: 'returned',
    items: [{ returnedQuantity: TWO_METRES, returningQuantity: 0 }],
  });
  expect(
    await (
      await mongo('payment')
    )
      .collection('refund')
      .countDocuments({ orderId, cause: 'return', status: 'refunded' }),
  ).toBe(1);
});

it('releases a return whose refund cannot be made, leaving the order as it was', async () => {
  const order = await sold('cash');
  const orderId = String(order['id']);

  await kill(PAYMENT_PORT, 'SIGTERM');
  let flowId: string | undefined;
  try {
    flowId = await flowOf(await returnOf(orderId, ONE_METRE));
    // The refund is the pivot, never sent to a process that is not there:
    // nothing is in doubt, so the claim is undone (#824).
    const ended = await finished(flowId, 180_000);
    expect(ended.state).toBe('compensated');
  } finally {
    if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  }

  expect(await orderNamed(orderId)).toMatchObject({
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
