import { randomBytes, randomUUID } from 'node:crypto';

import { lineTotal } from '@r10c/business-ts-sales-vocabulary';

import {
  closeMongo,
  crossingHeaders,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  offeringIdsWith,
  ordersOf,
  present,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';
import { MAILBOX, mailsFor, mailText } from '../support/mail';

/**
 * Selling in a unit that is not a piece, on the real fleet (ADR 0082): the
 * seed's cable sold by the half metre from a metre, and its part priced per
 * hundred. Every figure after placement is the line's `lineTotal`, computed
 * once — the order, the capture, the commission, the certified order and the
 * receipt mail agree to the centavo — and stock moves in the item's own unit,
 * back as well as out.
 *
 * Then the races only a burst shows: holds on the last metres leave exactly
 * the metres there were, two first movements in different units leave one
 * unit on the item, and a publication never writes over an edit or a unit set
 * beside it.
 */
afterAll(closeMongo);

/** The hardware store's THHN cable, by the half metre from one. */
const METRE = offeringIdOf(HARDWARE, 'cable-thhn-12');
/** The hardware store's wood screws, priced per hundred, by the piece. */
const PER_HUNDRED = offeringIdOf(HARDWARE, 'tornillo-madera-8');

const STOCK_DB = `stock_${HARDWARE.organizationId}`;
const AGREEMENT_BASIS_POINTS = 800;

const published = async (offeringId: string) => {
  const found = await (
    await mongo('marketplace')
  )
    .collection('published-offering')
    .findOne({ offeringId });
  return present(
    found ?? undefined,
    `${offeringId} published — reset the lab (pnpm run back-office:dev:reset)`,
  );
};

const stockOf = async (offeringId: string) => {
  const found = await (
    await mongo(STOCK_DB)
  )
    .collection('stock-item')
    .findOne({ offeringId });
  return present(found ?? undefined, `a stock item for ${offeringId}`);
};

const key = () => `"${randomBytes(16).toString('hex')}"`;

/** The demo vendor's catalog, as the back office calls it. */
/** What the service answers: a record's members, or a refusal's code. */
interface Answer {
  readonly code?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

const admin = async (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
) => {
  const res = await fetch(`${FLEET.marketplaceAdmin}/api/${path}`, {
    method,
    headers: {
      authorization: await vendorBearer(HARDWARE.organizationId),
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text === '' ? {} : JSON.parse(text)) as Answer,
  };
};

const offering = async (id: string) =>
  (await admin('GET', `product-offering/${id}`)).body['data'] as Record<
    string,
    unknown
  >;

// End to end includes the receipt mail, so it needs a mailbox to read.
it.runIf(MAILBOX !== undefined)(
  'sells 3.5 m by card at its line total, end to end',
  async () => {
    const cable = await published(METRE);
    expect(cable).toMatchObject({
      saleUnit: 'M',
      quantityStep: 500,
      quantityMinimum: 1000,
      pricePer: 1,
      currency: 'GTQ',
    });
    const amount = Number(cable['amount']);
    const expected = lineTotal({
      amount,
      quantity: 3500,
      saleUnit: 'M',
      pricePer: 1,
    });
    const before = await stockOf(METRE);
    expect(before['unit']).toBe('M');

    const checkout = await startCheckout([
      {
        vendorId: HARDWARE.organizationId,
        paymentMethod: 'card',
        lines: [{ offeringId: METRE, quantity: 3500, amount }],
      },
    ]);
    expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
    expect(
      (await settled(checkout.flowId, { capability: checkout.capability }))
        .state,
    ).toBe('completed');

    const [order] = await ordersOf(checkout.flowId);
    const orderId = String(order?.['id']);
    expect(order?.['items']).toMatchObject([
      {
        offeringId: METRE,
        saleUnit: 'M',
        quantity: 3500,
        pricePer: 1,
        lineTotal: expected,
      },
    ]);
    expect(order?.['totalAmount']).toBe(expected);

    // The capture took the line total, never 3500 × the metre's price.
    const [allocation] = await (
      await mongo('payment')
    )
      .collection('payment-allocation')
      .find({ orderId })
      .toArray();
    expect(Number(allocation?.['captured'])).toBe(expected);

    // The hold converted to a sale of exactly 3.5 m, in metres.
    const after = await eventually(
      () => stockOf(METRE),
      item => Number(item['onHand']) === Number(before['onHand']) - 3500,
      { timeoutMs: 30_000, what: 'the sale of 3.5 m on the ledger' },
    );
    expect(after).toMatchObject({ unit: 'M', reserved: before['reserved'] });

    // The commission is priced on the line total.
    const [entry] = await eventually(
      async () =>
        (await mongo('settlement'))
          .collection('commission-entry')
          .find({ orderId, kind: 'sale' })
          .toArray(),
      rows => rows.length === 1,
      { timeoutMs: 60_000, what: 'the sale’s commission line' },
    );
    expect(entry).toMatchObject({
      saleAmount: expected,
      commissionAmount: Math.round(
        (expected * AGREEMENT_BASIS_POINTS) / 10_000,
      ),
    });

    // The FEL sweep certifies the order as placed. The simulated certifier
    // signs no amounts, so what is checked is that the document is issued for
    // an order whose total and IVA come from the line total (ADR 0078 §6).
    const certified = await eventually(
      async () =>
        (await mongo('order'))
          .collection('product-order')
          .findOne({ id: orderId }),
      row => typeof row?.['fiscalAuthorization'] === 'string',
      { timeoutMs: 90_000, what: 'the measured order’s FEL document' },
    );
    expect(certified?.['totalAmount']).toBe(expected);
    expect(certified?.['taxAmount']).toBe(
      expected - Math.round((expected * 10_000) / 11_200),
    );

    // The receipt mail states the metres and the line's total, never 3500.
    const group = await (
      await mongo('order')
    )
      .collection('checkout-group')
      .findOne({ id: checkout.flowId });
    const number = String(group?.['number']);
    const [first] = await eventually(
      () => mailsFor(number),
      found => found.length > 0,
      { timeoutMs: 60_000, what: `the receipt mail for ${number}` },
    );
    const text = await mailText(String(first?.ID));
    expect(text).toContain('3.5 m');
    expect(text).not.toContain('3500');
    expect(text).toContain(
      new Intl.NumberFormat('es-GT', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(expected / 100),
    );
  },
);

it('charges a part priced per hundred by the hundred', async () => {
  const part = await published(PER_HUNDRED);
  expect(part).toMatchObject({ saleUnit: 'UN', pricePer: 100 });
  const amount = Number(part['amount']);
  // 250 at the hundred's price: two and a half hundreds, rounded half up.
  const expected = lineTotal({
    amount,
    quantity: 250,
    saleUnit: 'UN',
    pricePer: 100,
  });
  expect(expected).toBe(Math.round((amount * 250) / 100));

  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'cod',
      lines: [{ offeringId: PER_HUNDRED, quantity: 250, amount }],
    },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  expect(
    (await settled(checkout.flowId, { capability: checkout.capability })).state,
  ).toBe('completed');
  const [order] = await ordersOf(checkout.flowId);
  expect(order?.['totalAmount']).toBe(expected);
  expect(order?.['items']).toMatchObject([{ lineTotal: expected }]);
});

it('puts back exactly what a cancelled measured order took, in metres', async () => {
  const cable = await published(METRE);
  const amount = Number(cable['amount']);
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const before = await stockOf(METRE);

  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'cod',
      lines: [{ offeringId: METRE, quantity: 3500, amount }],
    },
  ]);
  expect(checkout.status).toBe(202);
  await settled(checkout.flowId, { capability: checkout.capability });
  const [order] = await ordersOf(checkout.flowId);
  const orderId = String(order?.['id']);

  const cancelled = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/cancel`,
    {
      method: 'POST',
      headers: { authorization: bearer, 'content-type': 'application/json' },
      body: '{}',
    },
  );
  expect(cancelled.status).toBeLessThan(300);

  const restored = await eventually(
    async () =>
      (await mongo(STOCK_DB))
        .collection('stock-movement')
        .find({ causeId: orderId, reason: 'cancellation' })
        .toArray(),
    rows => rows.length === 1,
    { timeoutMs: 60_000, what: 'the cancellation’s restoration' },
  );
  expect(restored[0]).toMatchObject({ unit: 'M', quantity: 3500 });
  const after = await stockOf(METRE);
  expect(Number(after['onHand']) - Number(after['reserved'])).toBe(
    Number(before['onHand']) - Number(before['reserved']),
  );
});

it('refuses at the till a quantity the cable is not sold in, and sells one it is', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const sell = (quantity: number) =>
    fetch(`${FLEET.sales}/api/sales-channel/sales-channel-counter/sell`, {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({
        paymentMethod: 'cash',
        lines: [{ offeringId: METRE, quantity }],
      }),
    });

  const offStep = await sell(1200);
  expect(offStep.status).toBe(400);
  expect(await offStep.json()).toMatchObject({ code: 'quantityOffStep' });
  const below = await sell(500);
  expect(below.status).toBe(400);
  expect(await below.json()).toMatchObject({ code: 'quantityBelowMinimum' });

  const sold = await sell(3500);
  expect(sold.status).toBe(202);
  const flowId = String(
    ((await sold.json()) as { data?: { flowId?: string } }).data?.flowId,
  );
  expect((await settled(flowId, { bearer })).state).toBe('completed');
  const cable = await published(METRE);
  const [order] = await ordersOf(flowId);
  expect(order?.['totalAmount']).toBe(
    lineTotal({
      amount: Number(cable['amount']),
      quantity: 3500,
      saleUnit: 'M',
      pricePer: 1,
    }),
  );
  // #781: the cash is in the vendor's till, so settlement books the sale as
  // the vendor's and its payout debits only the cut — never the gross.
  const entry = await eventually(
    async () =>
      (await mongo('settlement'))
        .collection('commission-entry')
        .findOne({ orderId: order?.['id'], kind: 'sale' }),
    found => found !== null,
    { timeoutMs: 60_000, what: 'the counter sale’s ledger line' },
  );
  expect(entry).toMatchObject({ collectedBy: 'vendor' });
});

it('lets holds on the last metres take exactly the metres there are', async () => {
  const item = await stockOf(METRE);
  const free = Number(item['onHand']) - Number(item['reserved']);
  const share = Math.floor(free / 3);
  const remainder = free - share * 3;
  const hold = (quantity: number) =>
    crossingHeaders('stock-service').then(headers =>
      fetch(`${FLEET.stock}/api/reservation`, {
        method: 'POST',
        headers: {
          ...headers,
          'idempotency-key': key(),
          'x-organization-id': HARDWARE.organizationId,
        },
        body: JSON.stringify({ offeringId: METRE, unit: 'M', quantity }),
      }).then(async res => ({
        status: res.status,
        body: (await res.json()) as {
          code?: string;
          data?: { id?: string };
        },
      })),
    );

  // Six holds for twice what is free: three fit, three must not.
  const answers = await Promise.all(
    Array.from({ length: 6 }, () => hold(share)),
  );
  const taken = answers.filter(answer => answer.status < 300);
  expect(taken).toHaveLength(3);
  expect(
    answers
      .filter(answer => answer.status >= 300)
      .map(answer => answer.body.code),
  ).toEqual(['insufficientStock', 'insufficientStock', 'insufficientStock']);
  const held = await stockOf(METRE);
  expect(Number(held['onHand']) - Number(held['reserved'])).toBe(remainder);

  // Released, so the lab is left as it was.
  const headers = await crossingHeaders('stock-service');
  await Promise.all(
    taken.map(answer =>
      fetch(`${FLEET.stock}/api/reservation/${String(answer.body.data?.id)}`, {
        method: 'DELETE',
        headers: {
          ...headers,
          'idempotency-key': key(),
          'x-organization-id': HARDWARE.organizationId,
        },
      }),
    ),
  );
  expect(Number((await stockOf(METRE))['reserved'])).toBe(
    Number(item['reserved']),
  );
});

it('fixes a new item’s unit by whichever first movement wins', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const offeringId = `live-unit-race-${randomBytes(4).toString('hex')}`;
  const receive = (unit: 'UN' | 'M') =>
    fetch(`${FLEET.stock}/api/stock-movement`, {
      method: 'POST',
      headers: { authorization: bearer, 'content-type': 'application/json' },
      body: JSON.stringify({
        meta: { type: 'entity', entity: 'stock-movement' },
        data: { offeringId, unit, quantity: 5000, reason: 'receipt' },
      }),
    }).then(async res => ({
      unit,
      status: res.status,
      body: (await res.json()) as { code?: string },
    }));

  const answers = await Promise.all(
    Array.from({ length: 8 }, (_, n) => receive(n % 2 === 0 ? 'UN' : 'M')),
  );
  const item = await stockOf(offeringId);
  // Every movement in the winning unit landed; every one in the other was
  // refused `unitMismatch`, never added to a total that would mean nothing.
  for (const answer of answers) {
    if (answer.unit === item['unit']) expect(answer.status).toBeLessThan(300);
    else expect(answer.body.code).toBe('unitMismatch');
  }
  expect(item['onHand']).toBe(4 * 5000);
});

/**
 * A publication once wrote the whole record back, filtered on its status and
 * not its revision, so an edit landing between its read and its write was
 * lost without a word (#750). Each round races the two on one published
 * offering; whichever answers, an edit that was answered `200` is still there.
 */
it('never loses an edit a publication raced', async () => {
  const id = offeringIdOf(HARDWARE, 'martillo-16');
  for (let round = 0; round < 6; round += 1) {
    const before = await offering(id);
    expect(before['status']).toBe('published');
    const name = `Edición ${String(round)} ${randomBytes(3).toString('hex')}`;
    const [edited, publishedAnswer] = await Promise.all([
      admin('PUT', `product-offering/${id}`, {
        meta: { type: 'entity', entity: 'product-offering' },
        data: { ...before, name },
      }),
      admin('POST', `product-offering/${id}/publish`, {}),
    ]);
    // Every answer is a decision, never a lost write.
    expect([200, 409]).toContain(edited.status);
    expect([200, 409]).toContain(publishedAnswer.status);
    if (publishedAnswer.status === 409) {
      expect(publishedAnswer.body['code']).toBe('offeringChanged');
    }
    const after = await offering(id);
    if (edited.status === 200) expect(after['name']).toBe(name);
    else expect(after['name']).toBe(before['name']);
  }
});

/**
 * The same race between a publication and `set-sale-unit`, which is legal
 * only until an offering's first publication (ADR 0082 §3). Whatever order
 * they land in, a unit that was answered `200` is the record's, and a
 * publication carries the unit the record held when it committed.
 */
it('never loses a sale unit a publication raced', async () => {
  // The hardware store's drafts: published by the race, so a second pass
  // needs a reset, as it always did.
  for (const id of offeringIdsWith(HARDWARE, 'draft')) {
    const before = await offering(id);
    expect(before['status']).toBe('draft');
    const [unitSet, publishedAnswer] = await Promise.all([
      admin('POST', `product-offering/${id}/set-sale-unit`, { saleUnit: 'M' }),
      admin('POST', `product-offering/${id}/publish`, {}),
    ]);
    expect(unitSet.status).toBeLessThan(500);
    expect(publishedAnswer.status).toBeLessThan(500);
    const after = await offering(id);
    if (unitSet.status === 200) expect(after['saleUnit']).toBe('M');
    else expect(after['saleUnit']).toBe(before['saleUnit']);
    if (publishedAnswer.status === 200) {
      const projected = await eventually(
        () => published(id),
        row => row['saleUnit'] !== undefined,
        { timeoutMs: 30_000, what: `${id}'s publication` },
      );
      expect(projected['saleUnit']).toBe(after['saleUnit']);
    }
  }
});

/**
 * Volume prices (ADR 0082 §8): the seed's wood screws step down from 500 and
 * from 1000. The till names no amount, so the tier is chosen by sales-service
 * from the projection, and the order line keeps the amount and the `from`.
 */
it('charges a whole till line the volume price its quantity reaches', async () => {
  const part = await published(PER_HUNDRED);
  expect(part['tiers']).toEqual([
    { from: 500, amount: 700 },
    { from: 1000, amount: 600 },
  ]);
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const sold = await fetch(
    `${FLEET.sales}/api/sales-channel/sales-channel-counter/sell`,
    {
      method: 'POST',
      headers: {
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: JSON.stringify({
        paymentMethod: 'cash',
        lines: [{ offeringId: PER_HUNDRED, quantity: 1000 }],
      }),
    },
  );
  expect(sold.status).toBe(202);
  const flowId = String(
    ((await sold.json()) as { data?: { flowId?: string } }).data?.flowId,
  );
  expect((await settled(flowId, { bearer })).state).toBe('completed');
  const [order] = await ordersOf(flowId);
  // A thousand at Q6.00 the hundred: Q60.00, not the Q80.00 the base asks.
  expect(order?.['items']).toMatchObject([
    { amount: 600, tierFrom: 1000, pricePer: 100, lineTotal: 6000 },
  ]);
  expect(order?.['totalAmount']).toBe(6000);
});

it('sets a seeded price’s tiers by its verb, once per revision, and guards the base', async () => {
  const priceId = PER_HUNDRED.replace(
    'product-offering-',
    'product-offering-price-',
  );
  const read = (await admin('GET', `product-offering-price/${priceId}`)).body[
    'data'
  ] as Record<string, unknown>;
  const tiers = [
    { from: 500, amount: 700 },
    { from: 1000, amount: 600 },
  ];

  // The seeded price has no revision: the verb writes it while it has none.
  const set = await admin(
    'POST',
    `product-offering-price/${priceId}/set-price-tiers`,
    {
      tiers,
      ...(read['revision'] === undefined ? {} : { revision: read['revision'] }),
    },
  );
  expect(set.status, JSON.stringify(set.body)).toBe(200);
  const revision = Number(set.body['data']['revision']);

  // The same read again lost: another write moved the revision.
  const stale = await admin(
    'POST',
    `product-offering-price/${priceId}/set-price-tiers`,
    { tiers, revision: revision - 1 },
  );
  expect(stale.status).toBe(409);
  expect(stale.body['code']).toBe('priceChanged');

  // A tier no cheaper than the price is refused.
  const dear = await admin(
    'POST',
    `product-offering-price/${priceId}/set-price-tiers`,
    { tiers: [{ from: 500, amount: 900 }], revision },
  );
  expect(dear.status).toBe(400);
  expect(dear.body).toMatchObject({
    code: 'priceTiersInvalid',
    problem: 'notCheaper',
  });

  // A save carries the tiers across, and refuses a base lowered onto them.
  const current = (await admin('GET', `product-offering-price/${priceId}`))
    .body['data'] as Record<string, unknown>;
  expect(current['tiers']).toEqual(tiers);
  const lowered = await admin('PUT', `product-offering-price/${priceId}`, {
    meta: { type: 'entity', entity: 'product-offering-price' },
    data: { ...current, amount: 700 },
  });
  expect(lowered.status).toBe(400);
  expect(lowered.body['code']).toBe('priceTiersInvalid');
});
