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
import { MAILBOX, mailsFor } from '../support/mail';

/**
 * Interest and reminders on a customer's account, on the live fleet
 * ([ADR 0091](../../../../docs/adr/0091-interest-is-a-movement-and-a-reminder-is-a-claim.md)):
 * a sale on account whose charge is long overdue earns its closed month's
 * interest once however many sweeps pass, the customer is reminded by mail,
 * and a burst of waivers forgives it once and never more than was charged.
 */
afterAll(closeMongo);

const CUSTOMER = 'customer-constructora-sol';
const EMAIL = 'compras@constructora-sol.test';
const CHANNEL = 'sales-channel-counter';
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
const SALES_DB = `sales_${HARDWARE.organizationId}`;
const DAY = 86_400_000;
const WAIVERS = Number(process.env['LIVE_RACE_CLICKS'] ?? 6);

const key = () => `"${randomBytes(16).toString('hex')}"`;

/** The month that closed last, `YYYY-MM`, as the sweep names its period. */
const closedMonth = () => {
  const now = new Date();
  const last = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  return last.toISOString().slice(0, 7);
};

it('posts a closed month’s interest once, reminds the customer, and forgives it once', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const sale = await fetch(`${FLEET.sales}/api/sales-channel/${CHANNEL}/sell`, {
    method: 'POST',
    headers: {
      authorization: bearer,
      'content-type': 'application/json',
      'idempotency-key': key(),
    },
    body: JSON.stringify({
      paymentMethod: 'account',
      customerId: CUSTOMER,
      lines: [{ offeringId: CABLE, quantity: 2000 }],
    }),
  });
  const flowId = present(
    ((await sale.json()) as { data?: { flowId?: string } }).data?.flowId,
    'the sale’s flow',
  );
  expect((await settled(flowId, { bearer })).state).toBe('completed');
  const orderId = String(
    present((await ordersOf(flowId))[0], 'the order')['id'],
  );

  // The charge, as though it were made seventy days ago: overdue well before
  // the last month closed.
  const sales = await mongo(SALES_DB);
  const movements = sales.collection('account-movement');
  const charged = await movements.updateOne(
    { orderId, kind: 'charge' },
    { $set: { recordedAt: new Date(Date.now() - 70 * DAY) } },
  );
  expect(charged.matchedCount).toBe(1);

  const interestId = `${CUSTOMER}:interest:${closedMonth()}`;
  const posted = await eventually(
    () => movements.findOne({ id: interestId }),
    found => found !== null,
    // The sweep passes once a minute (`sales.receivablesSweepMs`).
    { timeoutMs: 150_000, what: 'the closed month’s interest' },
  );
  expect(posted).toMatchObject({ kind: 'interest', customerId: CUSTOMER });
  expect(Number(posted?.['amount'])).toBeGreaterThan(0);
  // A later sweep skips it rather than post it again.
  await new Promise(resolve => setTimeout(resolve, 70_000));
  expect(await movements.countDocuments({ id: interestId })).toBe(1);

  if (MAILBOX !== undefined) {
    await eventually(
      () => mailsFor(`to:${EMAIL}`),
      found => found.length > 0,
      { timeoutMs: 150_000, what: 'the reminder in the mailbox' },
    );
  }

  // Waivers of all the open interest, at once: one lands, the rest find
  // nothing left to forgive.
  const account = present(
    (await sales.collection('customer-account').findOne({ id: CUSTOMER })) ??
      undefined,
    'the customer’s account',
  );
  // On a lab this spec already ran on, the month's interest was posted and
  // forgiven then: nothing is open, and every waiver finds nothing to forgive.
  const open = Number(account['interestOpen']);
  const waived = await movements.countDocuments({
    customerId: CUSTOMER,
    kind: 'interest-waiver',
  });
  if (waived === 0)
    expect(open).toBeGreaterThanOrEqual(Number(posted?.['amount']));
  const answers = await Promise.all(
    Array.from({ length: WAIVERS }, () =>
      fetch(`${FLEET.sales}/api/customer/${CUSTOMER}/waive-interest`, {
        method: 'POST',
        headers: {
          authorization: bearer,
          'content-type': 'application/json',
          'idempotency-key': key(),
        },
        body: JSON.stringify({
          amount: Math.max(open, 1),
          currency: 'GTQ',
          reference: 'Prueba en vivo',
        }),
      }).then(async res => ({
        status: res.status,
        code: res.ok
          ? undefined
          : ((await res.json()) as { code?: string }).code,
      })),
    ),
  );
  expect(answers.filter(answer => answer.status === 200)).toHaveLength(
    open > 0 ? 1 : 0,
  );
  for (const answer of answers)
    if (answer.status !== 200)
      expect(answer.code).toBe('interestWaiverExceedsInterest');
}, 600_000);
