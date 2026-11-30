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
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * What is bought together, learned from real orders (ADR 0087): the pair
 * counts marketplace-service folds from a paid order — `order.placed` joined
 * to `payment.captured` — and takes back on `order.cancelled`, served above
 * `marketplace.affinityMinOrders` (2) as ids. A checkout that failed after
 * placing its order is never counted.
 *
 * Each test buys its own pair of the hardware store's products, so a rerun on
 * a lab that kept its data starts from what the last run left and asserts by
 * difference. The burst is the concurrency proof the cell's fake cannot give.
 */
afterAll(closeMongo);

const HAMMER = offeringIdOf(HARDWARE, 'martillo-16');
const TAPE = offeringIdOf(HARDWARE, 'cinta-metrica-5');
const PLIERS = offeringIdOf(HARDWARE, 'alicate-electricista');
const SWITCH = offeringIdOf(HARDWARE, 'apagador-sencillo');
const BOX = offeringIdOf(HARDWARE, 'caja-rectangular');
/** In stock enough for the whole burst on a fresh lab, unlike the box. */
const OUTLET = offeringIdOf(HARDWARE, 'tomacorriente-doble');

const published = async (offeringId: string) =>
  present(
    (await (
      await mongo('marketplace')
    )
      .collection('published-offering')
      .findOne({ offeringId })) ?? undefined,
    `${offeringId} published — reset the lab (pnpm run back-office:dev:reset)`,
  );

/**
 * One card checkout holding one of each offering: captured at its pivot, so
 * the order is paid when the flow completes. Answers the order, or none for
 * a checkout that failed — refused, say, for the last of the stock.
 */
const buyTogether = async (...offeringIds: string[]) => {
  const lines = await Promise.all(
    offeringIds.map(async offeringId => ({
      offeringId,
      quantity: 1,
      amount: Number((await published(offeringId))['amount']),
    })),
  );
  const checkout = await startCheckout([
    { vendorId: HARDWARE.organizationId, paymentMethod: 'card', lines },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  const status = await settled(checkout.flowId, {
    capability: checkout.capability,
  });
  if (status.state !== 'completed') return undefined;
  const [order] = await ordersOf(checkout.flowId);
  return String(present(order, `the order of ${checkout.flowId}`)['id']);
};

/** As {@link buyTogether}, for a checkout the test needs to have stood. */
const bought = async (...offeringIds: string[]) =>
  present(await buyTogether(...offeringIds), 'a completed checkout');

/** How many orders the store holds `a` and `b` bought together in. */
const pairCount = async (a: string, b: string) =>
  Number(
    (
      await (
        await mongo('marketplace')
      )
        .collection('purchase-affinity-pair')
        .findOne({
          vendorId: HARDWARE.organizationId,
          offeringId: a,
          withOfferingId: b,
        })
    )?.['count'] ?? 0,
  );

/** What the storefront would read as learned beside `offeringId`. */
const companions = async (offeringId: string) => {
  const res = await fetch(
    `${FLEET.marketplace}/api/purchase-affinity/${offeringId}`,
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: string[] }).items;
};

it('learns a pair after two orders, both ways, and serves no count', async () => {
  const before = await pairCount(HAMMER, TAPE);
  await bought(HAMMER, TAPE);
  await bought(HAMMER, TAPE);

  await eventually(
    () => pairCount(HAMMER, TAPE),
    count => count === before + 2,
    { timeoutMs: 60_000, what: 'the hammer and tape counted twice' },
  );
  expect(await pairCount(TAPE, HAMMER)).toBe(before + 2);
  expect(await companions(HAMMER)).toContain(TAPE);
  expect(await companions(TAPE)).toContain(HAMMER);
  const body = await (
    await fetch(`${FLEET.marketplace}/api/purchase-affinity/${HAMMER}`)
  ).text();
  expect(body).not.toMatch(/count/);
});

it('takes a cancelled order back, and does not count a redelivered placement twice', async () => {
  const before = await pairCount(PLIERS, TAPE);
  const orderId = await bought(PLIERS, TAPE);
  await eventually(
    () => pairCount(PLIERS, TAPE),
    count => count === before + 1,
    { timeoutMs: 60_000, what: 'the pliers and tape counted' },
  );

  // A redelivery: the order's outbox entry goes back to unsent, so the relay
  // publishes the same event, under the same id, a second time.
  const outbox = (await mongo('order')).collection('outbox');
  const placed = await outbox.updateOne(
    { eventId: `${orderId}:placed` },
    { $set: { sent: false } },
  );
  expect(placed.matchedCount).toBe(1);
  await eventually(
    async () =>
      (await outbox.findOne({ eventId: `${orderId}:placed` }))?.['sent'],
    sent => sent === true,
    { timeoutMs: 60_000, what: 'the placement published again' },
  );

  const cancelled = await fetch(
    `${FLEET.order}/api/product-order/${orderId}/cancel`,
    {
      method: 'POST',
      headers: {
        authorization: await vendorBearer(HARDWARE.organizationId),
        'content-type': 'application/json',
      },
      body: '{}',
    },
  );
  expect(cancelled.status).toBeLessThan(300);

  await eventually(
    () => pairCount(PLIERS, TAPE),
    count => count === before,
    { timeoutMs: 90_000, what: 'the pliers and tape taken back once' },
  );
  const record = await (
    await mongo('marketplace')
  )
    .collection('purchase-affinity-order')
    .findOne({ orderId });
  expect(record).toMatchObject({ state: 'cancelled' });
});

it('counts a parallel burst of one pair once per order that stood, and never one that failed', async () => {
  const BURST = 10;
  const before = await pairCount(SWITCH, OUTLET);

  const orders = await Promise.all(
    Array.from({ length: BURST }, () => buyTogether(SWITCH, OUTLET)),
  );
  // Some may fail for the last of the stock: each was placed and then
  // deleted by its compensation, and must count nothing.
  const stood = orders.filter(one => one !== undefined).length;
  expect(stood).toBeGreaterThan(0);

  await eventually(
    () => pairCount(SWITCH, OUTLET),
    count => count >= before + stood,
    {
      timeoutMs: 120_000,
      what: `the switch and outlet counted ${stood} times`,
    },
  );
  // Settled, and not one more: a lost update, a double count or a failed
  // checkout counted would all show.
  await new Promise(resolve => setTimeout(resolve, 5000));
  expect(await pairCount(SWITCH, OUTLET)).toBe(before + stood);
  expect(await pairCount(OUTLET, SWITCH)).toBe(before + stood);
});

it('publishes the seller’s own suggestion, as seeded', async () => {
  expect(await published(SWITCH)).toMatchObject({
    suggestedOfferingIds: [BOX],
  });
});
