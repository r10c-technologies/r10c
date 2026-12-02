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
 * A vendor's customer on the real fleet (ADR 0088): the hardware store's
 * contractor, Constructora Sol, buys cable at their own price on account. The
 * charge moves the balance and the order is paid and documented like any
 * counter sale; a sale past the limit is undone before its commit point; a
 * payment on account brings the balance down; a burst of tills never passes
 * the limit together; and a sale whose payment step meets payment-service
 * down past the commit point waits and finishes once it is back (entifix
 * #356, grammar 3).
 */
afterAll(closeMongo);

const CUSTOMER = 'customer-constructora-sol';
const CHANNEL = 'sales-channel-counter';
/** Cable THHN #12, Q5.99 the metre on the list and Q5.20 for this customer. */
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
/** Two metres, in the metre's scale. */
const TWO_METRES = 2000;
/** What two metres cost this customer: Q5.20 × 2. */
const TWO_METRES_TOTAL = 1040;

const SALES_DB = `sales_${HARDWARE.organizationId}`;
const PAYMENT_PORT = 3106;
const PAYMENT_ENTRY = 'apps/payment-service/dist/main.js';

const key = () => `"${randomBytes(16).toString('hex')}"`;

const bearer = () => vendorBearer(HARDWARE.organizationId);

const statement = async () => {
  const res = await fetch(`${FLEET.sales}/api/customer/${CUSTOMER}/statement`, {
    headers: { authorization: await bearer() },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    readonly balance: number;
    readonly creditLimit: number;
    readonly available: number;
    readonly movements: readonly {
      readonly kind: string;
      readonly amount: number;
    }[];
  };
};

const setLimit = async (creditLimit: number) => {
  const res = await fetch(
    `${FLEET.sales}/api/customer/${CUSTOMER}/set-credit-limit`,
    {
      method: 'POST',
      headers: {
        authorization: await bearer(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ creditLimit, currency: 'GTQ' }),
    },
  );
  expect(res.status).toBe(200);
};

/** A counter sale of two metres of cable to the customer, on account. */
const sellOnAccount = async () => {
  const res = await fetch(`${FLEET.sales}/api/sales-channel/${CHANNEL}/sell`, {
    method: 'POST',
    headers: {
      authorization: await bearer(),
      'content-type': 'application/json',
      'idempotency-key': key(),
    },
    body: JSON.stringify({
      paymentMethod: 'account',
      customerId: CUSTOMER,
      lines: [{ offeringId: CABLE, quantity: TWO_METRES }],
    }),
  });
  const body = (await res.json()) as { data?: { flowId?: string } };
  expect(res.status, JSON.stringify(body)).toBe(202);
  return present(body.data?.flowId, 'the sale’s flow');
};

const finished = async (flowId: string, timeoutMs = 90_000) =>
  settled(flowId, { bearer: await bearer() }, { timeoutMs });

it('sells on account at the customer’s price, and the order is paid, documented and named', async () => {
  const before = await statement();
  expect(before.creditLimit).toBeGreaterThan(0);

  const flowId = await sellOnAccount();
  expect((await finished(flowId)).state).toBe('completed');

  const [order] = await ordersOf(flowId);
  expect(order).toMatchObject({
    paymentMethod: 'account',
    customerId: CUSTOMER,
    customerName: 'Constructora Sol',
    buyerTaxId: '12345679',
    items: [{ offeringId: CABLE, amount: 520, priceSource: 'customer' }],
  });
  expect((await statement()).balance).toBe(before.balance + TWO_METRES_TOTAL);

  // Paid by the account payment the flow recorded after its commit point,
  // and certified like any confirmed order (ADR 0078 §6).
  const payment = await eventually(
    async () =>
      (await mongo('payment'))
        .collection('payment')
        .findOne({ groupId: flowId, paymentMethod: 'account' }),
    found => found !== null,
    { what: 'the account payment' },
  );
  expect(payment?.['status']).toBe('captured');
  await eventually(
    async () =>
      (await mongo('order'))
        .collection('product-order')
        .findOne({ groupId: flowId }),
    found => typeof found?.['fiscalAuthorization'] === 'string',
    { timeoutMs: 90_000, what: 'the order’s FEL document' },
  );
});

it('undoes a sale that would pass the limit before its commit point', async () => {
  const before = await statement();
  await setLimit(before.balance);
  try {
    const flowId = await sellOnAccount();
    const ended = await finished(flowId);

    // Undone before its commit point: the projection reads a refused flow as
    // `failed`, naming the refusal, and nothing it held is left behind.
    expect(ended).toMatchObject({
      state: 'failed',
      failure: { code: 'creditLimitExceeded' },
    });
    expect(await ordersOf(flowId)).toEqual([]);
    expect((await statement()).balance).toBe(before.balance);
  } finally {
    await setLimit(before.creditLimit);
  }
});

it('holds a payment past what is owed as credit, and gives it back once to a burst of tills (ADR 0089 §6)', async () => {
  const before = await statement();
  const post = async (verb: string, amount: number) =>
    fetch(`${FLEET.sales}/api/customer/${CUSTOMER}/${verb}`, {
      method: 'POST',
      headers: {
        authorization: await bearer(),
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({ amount, currency: 'GTQ', reference: 'REC-LIVE' }),
    });

  expect((await post('record-payment', before.balance + 700)).status).toBe(200);
  const held = await statement();
  expect(held.balance).toBe(-700);
  expect(held.available).toBe(held.creditLimit + 700);
  expect(held.movements.at(-1)).toMatchObject({ kind: 'payment' });

  // Four tills hand the same credit back at once: one wins.
  const answers = await Promise.all(
    Array.from({ length: 4 }, () => post('refund-credit', 700)),
  );
  const codes = await Promise.all(
    answers
      .filter(answer => answer.status !== 200)
      .map(async answer => ((await answer.json()) as { code?: string }).code),
  );

  expect(answers.filter(answer => answer.status === 200)).toHaveLength(1);
  expect(codes).toEqual(Array(3).fill('creditRefundExceedsCredit'));
  const after = await statement();
  expect(after.balance).toBe(0);
  expect(after.movements.at(-1)).toMatchObject({
    kind: 'credit-refund',
    amount: 700,
  });
});

it('never lets a burst of tills pass the limit together', async () => {
  const before = await statement();
  // Room for exactly three sales; eight tills try at once.
  await setLimit(before.balance + 3 * TWO_METRES_TOTAL);
  try {
    const flows = await Promise.all(
      Array.from({ length: 8 }, () => sellOnAccount()),
    );
    const ended = await Promise.all(
      flows.map(flowId => finished(flowId, 180_000)),
    );

    expect(ended.filter(status => status.state === 'completed')).toHaveLength(
      3,
    );
    expect(
      ended
        .filter(status => status.state !== 'completed')
        .map(status => status.failure?.code),
    ).toEqual(Array(5).fill('creditLimitExceeded'));
    const after = await statement();
    expect(after.balance).toBe(before.balance + 3 * TWO_METRES_TOTAL);
    expect(after.balance).toBeLessThanOrEqual(after.creditLimit);
    // A refused charge writes nothing: the account holds exactly three more.
    expect(
      await (
        await mongo(SALES_DB)
      )
        .collection('account-movement')
        .countDocuments({ customerId: CUSTOMER, kind: 'charge' }),
    ).toBe(before.movements.filter(line => line.kind === 'charge').length + 3);
  } finally {
    await setLimit(before.creditLimit);
  }
});

it('waits out payment-service past the commit point, and finishes once it is back', async () => {
  const before = await statement();
  await kill(PAYMENT_PORT, 'SIGTERM');
  let flowId: string | undefined;
  try {
    flowId = await sellOnAccount();
    // Charged and committed, then stopped at recording the payment.
    await eventually(
      async () =>
        (await fetch(`${FLEET.realtime}/api/realtime/flow/${flowId}`, {
          headers: { authorization: await bearer() },
        }).then(res => (res.ok ? res.json() : undefined))) as
          { data?: { state?: string } } | undefined,
      status => status?.data?.state === 'suspended',
      { timeoutMs: 60_000, what: 'the sale to suspend past its commit point' },
    );
    expect((await statement()).balance).toBe(before.balance + TWO_METRES_TOTAL);
  } finally {
    if (!listening(PAYMENT_PORT)) await restart(PAYMENT_ENTRY, PAYMENT_PORT);
  }

  const ended = await finished(present(flowId, 'the sale’s flow'), 120_000);
  expect(ended.state).toBe('completed');
  expect(
    await (
      await mongo('payment')
    )
      .collection('payment')
      .countDocuments({ groupId: flowId, paymentMethod: 'account' }),
  ).toBe(1);
});
