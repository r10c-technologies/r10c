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
 * counts marketplace-service folds from `order.placed` and takes back on
 * `order.cancelled`, served above `marketplace.affinityMinOrders` (2) as ids.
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

const published = async (offeringId: string) =>
  present(
    (await (
      await mongo('marketplace')
    )
      .collection('published-offering')
      .findOne({ offeringId })) ?? undefined,
    `${offeringId} published — reset the lab (pnpm run back-office:dev:reset)`,
  );

/** One cash-on-delivery order holding one of each offering. */
const buyTogether = async (...offeringIds: string[]) => {
  const lines = await Promise.all(
    offeringIds.map(async offeringId => ({
      offeringId,
      quantity: 1,
      amount: Number((await published(offeringId))['amount']),
    })),
  );
  const checkout = await startCheckout([
    { vendorId: HARDWARE.organizationId, paymentMethod: 'cod', lines },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  await settled(checkout.flowId, { capability: checkout.capability });
  const [order] = await ordersOf(checkout.flowId);
  return String(present(order, `the order of ${checkout.flowId}`)['id']);
};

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
  await buyTogether(HAMMER, TAPE);
  await buyTogether(HAMMER, TAPE);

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
  const orderId = await buyTogether(PLIERS, TAPE);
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

it('counts a parallel burst of one pair exactly once per order', async () => {
  const BURST = 10;
  const before = await pairCount(SWITCH, BOX);

  await Promise.all(
    Array.from({ length: BURST }, () => buyTogether(SWITCH, BOX)),
  );

  await eventually(
    () => pairCount(SWITCH, BOX),
    count => count >= before + BURST,
    { timeoutMs: 120_000, what: `the switch and box counted ${BURST} times` },
  );
  // Settled, and not one more: a lost update or a double count both show.
  await new Promise(resolve => setTimeout(resolve, 3000));
  expect(await pairCount(SWITCH, BOX)).toBe(before + BURST);
  expect(await pairCount(BOX, SWITCH)).toBe(before + BURST);
});

it('publishes the seller’s own suggestion, as seeded', async () => {
  expect(await published(SWITCH)).toMatchObject({
    suggestedOfferingIds: [BOX],
  });
});
