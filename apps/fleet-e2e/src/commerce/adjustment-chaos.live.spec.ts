import { randomBytes } from 'node:crypto';

import {
  closeMongo,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  ordersOf,
  present,
  settled,
  sleep,
  startCheckout,
  vendorBearer,
} from '../support/lab';
import { kill, listening, restart } from '../support/processes';

/**
 * A process dies while a measured line is being adjusted
 * ([ADR 0092](../../../../docs/adr/0092-a-measured-line-is-adjusted-before-payment-with-the-buyers-consent.md) §4).
 * Whatever dies, the adjustment lands whole or not at all: the stock hold, the
 * order's lines and its group's total agree, and the payment that follows reads
 * whichever lines stand.
 */
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
const ORDERED = 2500;
const MEASURED = 2370;
const ORDER_PORT = 3105;
const ORDER_ENTRY = 'apps/order-service/dist/main.js';
const RUNNER_PORT = 35103;
const RUNNER = 'apps/transaction-service/dist/runner.js';
/** How long order-service stays down: past the participant's retry budget. */
const OUTAGE_MS = Number(process.env['LIVE_OUTAGE_MS'] ?? 45_000);

const key = () => `"${randomBytes(16).toString('hex')}"`;

afterAll(async () => {
  // Hand the fleet back whole, whatever the spec did.
  if (!listening(ORDER_PORT)) await restart(ORDER_ENTRY, ORDER_PORT);
  if (!listening(RUNNER_PORT))
    await restart(RUNNER, RUNNER_PORT, { WORKFLOW_REPLICA: '1' });
  await closeMongo();
});

/** A payment-link order for 2.5 m of cable, and the seller's 2.37 m proposal. */
const proposed = async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'link',
      lines: [
        {
          offeringId: CABLE,
          quantity: ORDERED,
          amount: await priceOf(CABLE),
        },
      ],
    },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  expect(
    (
      await settled(
        checkout.flowId,
        { capability: checkout.capability },
        { orWaiting: true },
      )
    ).state,
  ).toBe('waiting');
  const orderId = String(
    present((await ordersOf(checkout.flowId))[0], 'the order')['id'],
  );
  const res = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/adjust-lines`,
    {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({ lines: [{ itemIndex: 0, quantity: MEASURED }] }),
    },
  );
  const proposal = (await res.json()) as { data: { adjustmentId: string } };
  expect(res.status, JSON.stringify(proposal)).toBe(200);
  return {
    bearer,
    checkout,
    orderId,
    adjustmentId: proposal.data.adjustmentId,
  };
};

const priceOf = async (offeringId: string) =>
  Number(
    present(
      (await (
        await mongo('marketplace')
      )
        .collection('published-offering')
        .findOne({ offeringId })) ?? undefined,
      `${offeringId} published — reset the lab (pnpm run back-office:dev:reset)`,
    )['amount'],
  );

/** The buyer's acceptance, answered `202` with the adjustment's flow. */
const accept = async (orderId: string, nonce: string, adjustmentId: string) => {
  const res = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/buyer-adjustment-acceptance`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cancelNonce: nonce, adjustmentId }),
    },
  );
  const body = (await res.json()) as { data: { flowId: string } };
  expect(res.status, JSON.stringify(body)).toBe(202);
  return body.data.flowId;
};

/**
 * Whole or not at all: an applied adjustment moved the hold, the line and the
 * group to the measured cut, and any other end left all three as placed. No
 * claim is left open, and the payment that follows reads the order.
 */
const agreesWhole = async (
  { bearer, checkout, orderId }: Awaited<ReturnType<typeof proposed>>,
  flowId: string,
) => {
  const ended = await settled(flowId, { bearer }, { timeoutMs: 240_000 });
  const order = present(
    (await (
      await mongo('order')
    )
      .collection('product-order')
      .findOne({ id: orderId })) ?? undefined,
    'the order',
  );
  const applied = order['adjustmentStatus'] === 'applied';
  expect(
    applied ? ended.state : ['compensated', 'failed'].includes(ended.state),
    JSON.stringify({ ended, status: order['adjustmentStatus'] }),
  ).toBe(applied ? 'completed' : true);
  // Never left mid-way: claimed is a flow's state, not an end.
  expect(['applied', 'failed', 'rejected']).toContain(
    order['adjustmentStatus'],
  );

  const quantity = applied ? MEASURED : ORDERED;
  expect(order).toMatchObject({
    status: 'awaiting-payment',
    items: [{ quantity }],
  });
  const line = (order['items'] as Record<string, unknown>[])[0];
  const group = present(
    (await (
      await mongo('order')
    )
      .collection('checkout-group')
      .findOne({ id: checkout.flowId })) ?? undefined,
    'the group',
  );
  // One vendor in the basket, so the group's total is this order's.
  expect(group['totals']).toMatchObject([
    { amount: Number(order['totalAmount']) },
  ]);

  const hold = present(
    (await (
      await mongo(`stock_${HARDWARE.organizationId}`)
    )
      .collection('reservation')
      .findOne({ reference: `${checkout.flowId}:${CABLE}` })) ?? undefined,
    'the hold',
  );
  expect(hold['quantity']).toBe(line?.['stockQuantity'] ?? quantity);
  if (!applied) expect(hold['previousQuantity']).toBeUndefined();

  // The seller confirms, and the payment and the shipment read the order.
  const confirmed = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/confirm-payment`,
    {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({ reference: 'AUTH-CHAOS-1' }),
    },
  );
  expect(confirmed.status).toBe(200);
  expect(
    (await settled(checkout.flowId, { capability: checkout.capability })).state,
  ).toBe('completed');
  const allocation = present(
    (await (
      await mongo('payment')
    )
      .collection('payment-allocation')
      .findOne({ orderId })) ?? undefined,
    'the payment’s allocation',
  );
  expect(Number(allocation['captured'])).toBe(Number(order['totalAmount']));
  const shipment = await (
    await mongo(`fulfilment_${HARDWARE.organizationId}`)
  )
    .collection('shipping-order')
    .findOne({ orderId });
  expect(shipment?.['lines']).toMatchObject([{ quantity }]);
};

it('lands an adjustment whole or not at all when order-service dies under it', async () => {
  const sale = await proposed();
  const flowId = await accept(
    sale.orderId,
    sale.checkout.capability.nonce,
    sale.adjustmentId,
  );
  await kill(ORDER_PORT, 'SIGTERM');
  try {
    await sleep(OUTAGE_MS);
  } finally {
    if (!listening(ORDER_PORT)) await restart(ORDER_ENTRY, ORDER_PORT);
  }
  await agreesWhole(sale, flowId);
}, 600_000);

it('applies an adjustment exactly once across a killed runner', async () => {
  const sale = await proposed();
  const flowId = await accept(
    sale.orderId,
    sale.checkout.capability.nonce,
    sale.adjustmentId,
  );
  // The runner that may hold the flow dies without a chance to release it.
  await kill(RUNNER_PORT, 'SIGKILL');
  try {
    await sleep(5_000);
  } finally {
    if (!listening(RUNNER_PORT))
      await restart(RUNNER, RUNNER_PORT, { WORKFLOW_REPLICA: '1' });
  }
  await agreesWhole(sale, flowId);
  // Nothing interfered with the participants: the engine resumes it whole.
  expect(
    (
      await (
        await mongo('order')
      )
        .collection('product-order')
        .findOne({ id: sale.orderId })
    )?.['adjustmentStatus'],
  ).toBe('applied');
}, 600_000);
