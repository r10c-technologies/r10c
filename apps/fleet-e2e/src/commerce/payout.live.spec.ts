import { randomUUID } from 'node:crypto';

import { afterAll, expect, it } from 'vitest';

import {
  closeMongo,
  eventually,
  FLEET,
  HARDWARE,
  itemsOf,
  operatorBearer,
  ordersOf,
  PHONE,
  sellable,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * A payout paid, and one clawed back, on the real fleet
 * ([ADR 0058](../../../../docs/adr/0058-the-order-after-payment.md) §9): the
 * operator records the transfer that paid a pending payout exactly once
 * however many recordings race, and a vendor's sale reversed after its run
 * leaves a negative payout carried into the next run and netted there.
 */
afterAll(closeMongo);

interface Payout {
  readonly id: string;
  readonly runId: string;
  readonly vendorId: string;
  readonly amount: number;
  readonly status: string;
  readonly nettedIntoRunId?: string;
}

const read = async <A>(path: string): Promise<A> => {
  const res = await fetch(`${FLEET.settlement}/api${path}`, {
    headers: { authorization: await operatorBearer() },
  });
  expect(res.status, path).toBe(200);
  return ((await res.json()) as { data: A }).data;
};

const entriesOf = async (orderId: string) =>
  itemsOf(
    await read<{ items?: Array<{ kind: string }> }>(
      `/commission-entry?rsql=${encodeURIComponent(`orderId==${orderId}`)}`,
    ),
  );

/** A paid card sale of `quantity` from `vendorId`, and its order id. */
const sell = async (vendorId: string, quantity = 1) => {
  const offering = await sellable(vendorId, quantity);
  const checkout = await startCheckout([
    {
      vendorId,
      paymentMethod: 'card',
      lines: [
        { offeringId: offering.offeringId, quantity, amount: offering.amount },
      ],
    },
  ]);
  expect(checkout.status).toBe(202);
  expect(
    (await settled(checkout.flowId, { capability: checkout.capability })).state,
  ).toBe('completed');
  const [order] = await ordersOf(checkout.flowId);
  const orderId = String(order?.['id']);
  // Folded once both halves arrived: the capture and the placement.
  await eventually(
    () => entriesOf(orderId),
    entries => entries.length > 0,
    { what: `the commission entries of ${orderId}` },
  );
  return orderId;
};

/** A settlement run, and this vendor's payout in it. */
const run = async (vendorId: string) => {
  const res = await fetch(`${FLEET.settlement}/api/settlement-run`, {
    method: 'POST',
    headers: {
      authorization: await operatorBearer(),
      'content-type': 'application/json',
    },
    body: '{}',
  });
  expect(res.status).toBe(200);
  const runId = String(
    ((await res.json()) as { data: { runId: string } }).data.runId,
  );
  const [payout] = itemsOf(
    await read<{ items?: Payout[] }>(
      `/vendor-payout?rsql=${encodeURIComponent(`runId==${runId};vendorId==${vendorId}`)}`,
    ),
  );
  return { runId, payout };
};

const disburse = async (payoutId: string) =>
  fetch(`${FLEET.settlement}/api/vendor-payout/${payoutId}/disburse`, {
    method: 'POST',
    headers: {
      authorization: await operatorBearer(),
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    body: JSON.stringify({ transferReference: `TRF-${randomUUID()}` }),
  });

it('records a payout’s transfer once, however many recordings race', async () => {
  await sell(HARDWARE.organizationId);
  const { payout } = await run(HARDWARE.organizationId);
  expect(payout).toMatchObject({ status: 'pending' });
  const payoutId = String(payout?.id);

  const answers = await Promise.all([disburse(payoutId), disburse(payoutId)]);

  expect(answers.map(res => res.status).sort()).toEqual([200, 409]);
  expect(await read<Payout>(`/vendor-payout/${payoutId}`)).toMatchObject({
    status: 'disbursed',
  });
  // A vendor never records their own payout as paid.
  const own = await fetch(
    `${FLEET.settlement}/api/vendor-payout/${payoutId}/disburse`,
    {
      method: 'POST',
      headers: {
        authorization: await vendorBearer(HARDWARE.organizationId),
        'content-type': 'application/json',
        'idempotency-key': `"${randomUUID()}"`,
      },
      body: JSON.stringify({ transferReference: 'mine' }),
    },
  );
  expect(own.status).toBe(403);
});

it('carries a sale reversed after its run into the next, and nets it there', async () => {
  const orderId = await sell(PHONE.organizationId);
  await run(PHONE.organizationId);

  const cancelled = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/cancel`,
    {
      method: 'POST',
      headers: {
        authorization: await vendorBearer(PHONE.organizationId),
        'content-type': 'application/json',
      },
      body: '{}',
    },
  );
  expect(cancelled.status).toBeLessThan(300);
  // The mirror: the sale's lines reversed, unsettled, waiting for a run.
  await eventually(
    () => entriesOf(orderId),
    entries => entries.some(entry => entry.kind === 'reversal'),
    { what: `the reversal of ${orderId}` },
  );

  const clawBack = await run(PHONE.organizationId);
  expect(clawBack.payout).toMatchObject({ status: 'carried' });
  expect(Number(clawBack.payout?.amount)).toBeLessThan(0);

  await sell(PHONE.organizationId, 2);
  const next = await run(PHONE.organizationId);

  expect(next.payout).toMatchObject({ status: 'pending' });
  expect(
    await read<Payout>(`/vendor-payout/${String(clawBack.payout?.id)}`),
  ).toMatchObject({ status: 'netted', nettedIntoRunId: next.runId });
});
