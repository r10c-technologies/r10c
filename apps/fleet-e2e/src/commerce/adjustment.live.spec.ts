import { randomBytes } from 'node:crypto';

import { lineTotal } from '@r10c/business-ts-sales-vocabulary';

import {
  closeMongo,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  ordersOf,
  present,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * A measured line adjusted before payment, on the live fleet
 * ([ADR 0092](../../../../docs/adr/0092-a-measured-line-is-adjusted-before-payment-with-the-buyers-consent.md)):
 * a payment-link order for 2.5 m of cable, cut at 2.37 m. The seller proposes
 * it, the payment waits, the buyer accepts it — a burst of clicks, one flow —
 * and the hold, the order, the group, the recorded payment and the shipment
 * all carry the measured cut at the placed price.
 */
afterAll(closeMongo);

const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
const ORDERED = 2500;
const MEASURED = 2370;
const CLICKS = Number(process.env['LIVE_RACE_CLICKS'] ?? 8);

const key = () => `"${randomBytes(16).toString('hex')}"`;

it('applies an accepted adjustment once, and what follows payment reads the adjusted order', async () => {
  const offering = present(
    (await (
      await mongo('marketplace')
    )
      .collection('published-offering')
      .findOne({ offeringId: CABLE })) ?? undefined,
    `${CABLE} published — reset the lab (pnpm run back-office:dev:reset)`,
  );
  const amount = Number(offering['amount']);
  const pricePer = Number(offering['pricePer'] ?? 1) as 1;
  const bearer = await vendorBearer(HARDWARE.organizationId);

  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'link',
      lines: [{ offeringId: CABLE, quantity: ORDERED, amount }],
    },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  const parked = await settled(
    checkout.flowId,
    { capability: checkout.capability },
    { orWaiting: true },
  );
  expect(parked.state).toBe('waiting');
  const [placed] = await ordersOf(checkout.flowId);
  const orderId = String(present(placed, 'the order')['id']);

  // The seller proposes the measured cut, and the payment waits for the buyer.
  const proposed = await fetch(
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
  const proposal = (await proposed.json()) as {
    data: { adjustmentId: string; adjustmentTotal: number };
  };
  expect(proposed.status, JSON.stringify(proposal)).toBe(200);
  const adjusted = lineTotal({
    amount,
    pricePer,
    quantity: MEASURED,
    saleUnit: 'M',
  });
  expect(proposal.data.adjustmentTotal).toBe(adjusted);
  const confirm = () =>
    fetch(`${FLEET.order}/api/product-order/${orderId}/confirm-payment`, {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({ reference: 'AUTH-ADJ-1' }),
    });
  const held = await confirm();
  expect(held.status).toBe(409);
  expect(((await held.json()) as { code: string }).code).toBe(
    'adjustmentPending',
  );

  // The buyer accepts, many times at once: one flow, applied once.
  const answers = await Promise.all(
    Array.from({ length: CLICKS }, () =>
      fetch(
        `${FLEET.order}/api/product-order/${orderId}/buyer-adjustment-acceptance`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // As the storefront answers: the receipt follows the flow by its
          // own nonce, so the flow is told that nonce's digest.
          body: JSON.stringify({
            cancelNonce: checkout.capability.nonce,
            adjustmentId: proposal.data.adjustmentId,
            capabilityDigest: checkout.capability.digest,
          }),
        },
      ).then(async res => ({
        status: res.status,
        body: (await res.json()) as {
          code?: string;
          data?: { flowId?: string };
        },
      })),
    ),
  );
  const flows = new Set(
    answers.flatMap(answer =>
      answer.status === 202 ? [String(answer.body.data?.flowId)] : [],
    ),
  );
  expect(flows.size, JSON.stringify(answers)).toBe(1);
  for (const answer of answers)
    if (answer.status !== 202)
      expect(answer.body.code).toBe('noAdjustmentProposed');
  const [adjustmentFlow] = [...flows];
  expect((await settled(String(adjustmentFlow), { bearer })).state).toBe(
    'completed',
  );
  // The buyer's receipt, holding no session, reads it too.
  expect(
    (
      await settled(String(adjustmentFlow), {
        capability: checkout.capability,
      })
    ).state,
  ).toBe('completed');

  const orders = (await mongo('order')).collection('product-order');
  const after = present(
    (await orders.findOne({ id: orderId })) ?? undefined,
    'the order',
  );
  expect(after).toMatchObject({
    status: 'awaiting-payment',
    adjustmentStatus: 'applied',
    linesRevision: 1,
    totalAmount: adjusted,
    items: [{ quantity: MEASURED, lineTotal: adjusted }],
  });
  // The hold its checkout named by the group and the line (ADR 0092 §4).
  const hold = await (
    await mongo(`stock_${HARDWARE.organizationId}`)
  )
    .collection('reservation')
    .findOne({ reference: `${checkout.flowId}:${CABLE}` });
  expect(hold).toMatchObject({ quantity: MEASURED, previousQuantity: ORDERED });

  // Now the seller confirms, and what follows payment reads the order.
  expect((await confirm()).status).toBe(200);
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
  expect(Number(allocation['captured'])).toBe(adjusted);
  const shipment = await (
    await mongo(`fulfilment_${HARDWARE.organizationId}`)
  )
    .collection('shipping-order')
    .findOne({ orderId });
  expect(shipment?.['lines']).toMatchObject([{ quantity: MEASURED }]);
});
