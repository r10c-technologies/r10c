import {
  closeMongo,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  present,
  settled,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * Characteristics on the real fleet (ADR 0014): the hardware store's screws
 * are seeded with a head type, a length and a material that resolve to the
 * dictionary, the projection makes facets of what the terms hold, the
 * listing filters and counts by them, and an order line keeps them as sold.
 */
afterAll(closeMongo);

const SCREW = offeringIdOf(HARDWARE, 'tornillo-madera-8');
const DRYWALL = offeringIdOf(HARDWARE, 'tornillo-tablayeso');
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');

const MARKETPLACE =
  process.env['MARKETPLACE_SERVICE_URL'] ?? 'http://localhost:3100';

const published = async (offeringId: string) =>
  present(
    (await (
      await mongo('marketplace')
    )
      .collection('published-offering')
      .findOne({ offeringId })) ?? undefined,
    `${offeringId} published — reset the lab (pnpm run mp:dev:reset)`,
  );

const listed = async (rsql: string) => {
  const res = await fetch(
    `${MARKETPLACE}/api/published-offering?rsql=${encodeURIComponent(rsql)}&pageSize=100`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    data: { items: { offeringId: string }[] };
  };
  return body.data.items.map(item => item.offeringId).sort();
};

it('projects the seeded characteristics, a facet token for each a term holds', async () => {
  const screw = await published(SCREW);
  expect(screw['characteristicTokens']).toEqual(
    expect.arrayContaining([
      'headType:Phillips',
      'length:38',
      'material:Acero',
    ]),
  );
  const cable = await published(CABLE);
  // The gauge is the seller's own: shown, never a facet.
  expect(
    (cable['characteristics'] as { code: string }[]).map(one => one.code),
  ).toEqual(['material', 'gauge']);
  expect(cable['characteristicTokens']).toEqual(['material:Cobre']);
});

it('filters a listing by a term, OR within it and AND across terms', async () => {
  const phillips = await listed('characteristicTokens=in=(headType:Phillips)');
  expect(phillips).toEqual(expect.arrayContaining([SCREW, DRYWALL]));

  const short = await listed(
    'characteristicTokens=in=(headType:Phillips);characteristicTokens=in=(length:25)',
  );
  expect(short).toEqual([DRYWALL]);
});

it('counts each value of a term with $facets', async () => {
  const res = await fetch(
    `${MARKETPLACE}/api/published-offering/$facets?facet=characteristicTokens`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    data: Record<string, { value: string; count: number }[]>;
  };
  const copper = body.data['characteristicTokens']?.find(
    one => one.value === 'material:Cobre',
  );
  expect(copper?.count).toBeGreaterThanOrEqual(2);
});

it('refuses a value the pinned version does not allow, and states one it does', async () => {
  const bearer = await vendorBearer(HARDWARE.organizationId);
  const set = (value: string) =>
    fetch(
      `${FLEET.marketplaceAdmin}/api/product-offering/${SCREW}/set-characteristic-values`,
      {
        method: 'POST',
        headers: {
          authorization: bearer,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ values: [{ code: 'headType', value }] }),
      },
    );
  const refused = await set('Cuadrada');
  expect(refused.status).toBe(400);
  expect(((await refused.json()) as { code: string }).code).toBe(
    'characteristicValuesInvalid',
  );
  expect((await set('phillips')).status).toBe(200);
});

it('keeps the characteristics on the order line, as sold', async () => {
  const amount = Number((await published(DRYWALL))['amount']);
  const checkout = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'cod',
      lines: [{ offeringId: DRYWALL, quantity: 1, amount }],
    },
  ]);
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  const status = await settled(checkout.flowId, {
    capability: checkout.capability,
  });
  expect(status.state).toBe('completed');

  const order = present(
    (await (
      await mongo('order')
    )
      .collection('product-order')
      .findOne({ 'items.offeringId': DRYWALL }, { sort: { _id: -1 } })) ??
      undefined,
    'the order the checkout wrote',
  );
  const [line] = order['items'] as {
    characteristics?: { label: string; value: string }[];
  }[];
  expect(line?.characteristics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: 'Tipo de cabeza', value: 'Phillips' }),
      expect.objectContaining({ value: '25' }),
    ]),
  );
});
