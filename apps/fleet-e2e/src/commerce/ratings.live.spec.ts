import {
  closeMongo,
  configValue,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  ordersOf,
  present,
  recordGuide,
  sellable,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * A buyer rates what was delivered, on the real fleet
 * ([ADR 0094](../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)):
 * three delivered orders of one offering, rated by each receipt's
 * capability; the storefront's read shows the average only once three
 * ratings are in; a burst re-rating one line replaces it once, and the
 * projection's count never moves.
 */
afterAll(closeMongo);

const BURST = Number(process.env['LIVE_RACE_CLICKS'] ?? 6);

const summaryOf = async (offeringId: string) => {
  const res = await fetch(
    `${FLEET.marketplace}/api/offering-rating?ids=${encodeURIComponent(offeringId)}`,
  );
  expect(res.status).toBe(200);
  return (
    (await res.json()) as {
      items: { offeringId: string; average: number; count: number }[];
    }
  ).items[0];
};

it('rates delivered lines by the receipt, shows the average past the minimum, and replaces a rating once under a burst', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  // An offering nobody rated before this run: its average is this run's.
  const offering = await sellable(HARDWARE.organizationId, 3);
  const ratings = (await mongo('marketplace')).collection('offering-rating');
  await ratings.deleteMany({ offeringId: offering.offeringId });
  await (
    await mongo('marketplace')
  )
    .collection('offering-rating-line')
    .deleteMany({ offeringId: offering.offeringId });

  const delaySeconds = Number(
    await configValue(
      'fulfilment-service',
      'fulfilment',
      'courierSimulatorDelaySeconds',
    ),
  );
  const orders = (await mongo('order')).collection('product-order');
  const delivered = await Promise.all(
    [0, 1, 2].map(async index => {
      const checkout = await startCheckout([
        {
          vendorId: HARDWARE.organizationId,
          paymentMethod: 'cod',
          lines: [
            {
              offeringId: offering.offeringId,
              quantity: 1,
              amount: offering.amount,
            },
          ],
        },
      ]);
      expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
      expect(
        (await settled(checkout.flowId, { capability: checkout.capability }))
          .state,
      ).toBe('completed');
      const orderId = String(
        present((await ordersOf(checkout.flowId))[0], 'the order')['id'],
      );
      expect(
        (await recordGuide(orderId, bearer, `G-RATE-${index}`)).status,
      ).toBe(200);
      expect(
        (
          await fetch(
            `${FLEET.fulfilment}/api/shipping-order/${orderId}/dispatch`,
            {
              method: 'POST',
              headers: {
                authorization: bearer,
                'content-type': 'application/json',
              },
              body: '{}',
            },
          )
        ).status,
      ).toBe(202);
      await eventually(
        () => orders.findOne({ id: orderId }),
        order => order?.['status'] === 'fulfilled',
        {
          timeoutMs: (delaySeconds + 90) * 1000,
          what: 'the parcel to be delivered',
        },
      );
      return { orderId, nonce: checkout.capability.nonce };
    }),
  );

  const rate = (
    order: { orderId: string; nonce: string },
    stars: number,
    nonce = order.nonce,
  ) =>
    fetch(`${FLEET.order}/api/product-order/${order.orderId}/buyer-rating`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cancelNonce: nonce,
        ratings: [{ offeringId: offering.offeringId, stars }],
      }),
    });

  // Only the receipt's holder rates.
  expect(
    (await rate(present(delivered[0], 'an order'), 5, 'not-the-nonce')).status,
  ).toBe(401);

  const [one, two, three] = delivered.map(order => present(order, 'an order'));
  expect((await rate(one, 5)).status).toBe(200);
  expect((await rate(two, 4)).status).toBe(200);
  // Two ratings are below the minimum of three: nothing is shown yet.
  await eventually(
    () => ratings.findOne({ offeringId: offering.offeringId }),
    found => found?.['count'] === 2,
    { what: 'two ratings folded' },
  );
  expect(await summaryOf(offering.offeringId)).toBeUndefined();

  expect((await rate(three, 3)).status).toBe(200);
  await eventually(
    () => summaryOf(offering.offeringId),
    found => found?.count === 3,
    { what: 'the third rating to show' },
  );
  expect(await summaryOf(offering.offeringId)).toEqual({
    offeringId: offering.offeringId,
    average: 4,
    count: 3,
  });

  // A burst re-rating one line: every answer is a save, the count stays
  // three, and the line ends at one of the stars the burst sent.
  const answers = await Promise.all(
    Array.from({ length: BURST }, () => rate(one, 2)),
  );
  expect(answers.every(answer => answer.status === 200)).toBe(true);
  await eventually(
    () => summaryOf(offering.offeringId),
    found => found?.average === 3,
    { what: 'the replaced rating to fold' },
  );
  expect(await summaryOf(offering.offeringId)).toEqual({
    offeringId: offering.offeringId,
    average: 3,
    count: 3,
  });
}, 600_000);
