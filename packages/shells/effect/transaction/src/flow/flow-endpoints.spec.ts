import { IdempotencyKeyTag, TokenServiceTag } from '@entifix/business';
import type { Slip } from '@entifix/business/flow';
import { Unauthenticated } from '@entifix/core';
import { FlowEngineTag } from '@entifix/transactions';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { BuyerTermsTag } from './buyer-terms.js';
import { TaxRulesTag } from './checkout-tax.js';
import { DeliveryDialsTag, PaymentDialsTag } from './delivery-dials.js';
import { FLOW_STARTS, flowStartEndpoints } from './flow-endpoints.js';
import { VendorFactsTag } from './vendor-facts.js';

/** A published seller holding these entitlements, documented under the general regime. */
const sellerWith = (entitlements: readonly string[]) => ({
  holdsStock: entitlements.includes('stock-management'),
  acceptsCod: entitlements.includes('shipping-order-management'),
  // Not an entitlement: a published fact a seller authors (ADR 0081 §1),
  // marked here by a pseudo-entitlement so a case can name it.
  acceptsLink: entitlements.includes('link'),
  taxId: '10000003',
  legalName: 'Demo Vendor, S.A.',
  taxRegime: 'general',
  establishmentCode: '1',
});

const TAX_RULES = {
  general: { rateBasisPoints: 1200, basis: 'inclusive' },
  'small-taxpayer': { rateBasisPoints: 500, basis: 'gross' },
  simplified: { rateBasisPoints: 1200, basis: 'inclusive' },
} as const;

const [checkout, cancellation, delivery, returnStart, adjustmentStart] =
  flowStartEndpoints;

const DIALS = {
  awaitDeliveryMs: 1_209_600_000,
  awaitReturnMs: 2_592_000_000,
  awaitPickupMs: 1_209_600_000,
  paymentWindowMs: 172_800_000,
  paymentGraceMs: 3_600_000,
};

const PROVISIONED = ['stock-management', 'shipping-order-management'];

/** An engine that registers each key once, as the durable one does. */
const engine = () => {
  const started: Slip[] = [];
  const byKey = new Map<string, string>();
  return {
    started,
    service: {
      start: (slip: Slip, key: string) =>
        Effect.sync(() => {
          const first = byKey.get(key);
          if (first !== undefined) return { flowId: first };
          byKey.set(key, slip.flowId);
          started.push(slip);
          return { flowId: slip.flowId };
        }),
    },
  };
};

const world = (
  facts: Record<string, readonly string[]> = {},
  held: readonly string[] = [],
) => {
  const flows = engine();
  const run = <A, E>(
    endpoint: (typeof flowStartEndpoints)[number],
    payload: unknown,
    key = 'start-1',
  ) =>
    Effect.runPromise(
      Effect.result(
        (
          endpoint.handler({ payload } as never) as Effect.Effect<A, E, never>
        ).pipe(
          Effect.provideService(IdempotencyKeyTag, key),
          Effect.provideService(VendorFactsTag, {
            sellersOf: vendorIds =>
              Effect.succeed(
                new Map(
                  vendorIds.map(
                    id => [id, sellerWith(facts[id] ?? [])] as const,
                  ),
                ),
              ),
            heldAmong: offeringIds =>
              Effect.succeed(offeringIds.filter(id => held.includes(id))),
            suspendedAmong: vendorIds =>
              Effect.succeed(
                vendorIds.filter(id => (facts[id] ?? []).includes('suspended')),
              ),
          }),
          Effect.provideService(TaxRulesTag, TAX_RULES),
          // A buyer's token verifies to its party; Ana is linked at v-1.
          Effect.provideService(TokenServiceTag, {
            sign: () => Effect.die('unused'),
            verify: (token: string) =>
              token === 'token-ana'
                ? Effect.succeed({ partyId: 'party-ana', roles: ['buyer'] })
                : token === 'token-partyless'
                  ? Effect.succeed({ roles: ['buyer'] })
                  : token === 'token-office'
                    ? // A cashier's session, with a party and an organization.
                      Effect.succeed({
                        partyId: 'party-ana',
                        roles: ['admin'],
                        activeOrganizationId: 'v-1',
                      })
                    : Effect.fail(new Unauthenticated()),
          } as never),
          Effect.provideService(BuyerTermsTag, {
            termsOf: (vendorId: string, partyId: string) =>
              Effect.succeed(
                vendorId === 'v-1' && partyId === 'party-ana'
                  ? {
                      customerId: 'k-ana',
                      name: 'Ana López',
                      prices: [{ offeringId: 'o-1', amount: 400 }],
                    }
                  : undefined,
              ),
          }),
          Effect.provideService(FlowEngineTag, flows.service as never),
          Effect.provideService(DeliveryDialsTag, DIALS),
          Effect.provideService(PaymentDialsTag, DIALS),
        ),
      ),
    );
  return { flows, run };
};

const basket = {
  channel: { type: 'storefront' },
  vendors: [
    {
      vendorId: 'v-1',
      paymentMethod: 'card',
      lines: [
        {
          offeringId: 'o-1',
          name: 'Lámpara',
          specificationId: 'spec-1',
          specificationVersion: 1,
          saleUnit: 'UN',
          quantity: 1,
          amount: 500,
          pricePer: 1,
          currency: 'GTQ',
        },
      ],
      // What a caller says it holds is never what the coordinator believes.
      entitlements: ['everything'],
    },
  ],
  totals: [{ currency: 'GTQ', amount: 500 }],
  capabilityDigest: 'cap',
  contact: {
    name: 'Ana López',
    phone: '+50255551234',
    email: 'ana@correo.com',
    destination: {
      departamento: '01',
      municipio: '0108',
      addressLine: '5a avenida 12-34',
    },
  },
};

/** Nobody suspended and nothing held. */
const NO_STANDING = { suspended: [], held: [] };

describe('the flow start routes', () => {
  it('start each recipe by crossing, answered 202 and claimed by the engine', () => {
    expect(
      flowStartEndpoints.map(({ descriptor }) => [
        descriptor.method,
        descriptor.path,
        descriptor.guard,
        descriptor.idempotent,
        descriptor.accepted,
      ]),
    ).toEqual(
      [
        ['checkout', 'order-management:product-order:write'],
        ['cancellation', 'order-management:product-order:write'],
        ['delivery', 'shipping-order-management:shipping-order:dispatch-step'],
        ['return', 'order-management:product-order:write'],
        ['adjustment', 'order-management:product-order:write'],
      ].map(([name, permission]) => [
        'POST',
        `/api/flow/${name}`,
        { kind: 'crossing', permission, organization: false },
        'unit',
        true,
      ]),
    );
  });

  it('starts a checkout from what it verified: the vendors’ entitlements, and the group under the flow’s id', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(checkout, basket);

    const [slip] = flows.started;
    expect(answer).toMatchObject({
      _tag: 'Success',
      success: expect.objectContaining({
        meta: expect.objectContaining({ type: 'flowAccepted' }),
        data: {
          flowId: slip?.flowId,
          links: [
            { rel: 'status', href: `/api/realtime/flow/${slip?.flowId}` },
            { rel: 'stream', href: '/api/realtime/stream' },
          ],
        },
      }),
    });
    expect(slip?.stages[0]?.steps[0]?.parameters).toMatchObject({
      id: slip?.flowId,
    });
    expect(slip?.stages[1]?.steps[0]?.segment).toEqual({
      vendor: 'v-1',
      paymentMethod: 'card',
      entitlements: PROVISIONED,
    });
  });

  it('answers a repeated key with the flow the first start began', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const first = await run(checkout, basket);
    const again = await run(checkout, basket);

    expect(flows.started).toHaveLength(1);
    expect(again).toEqual(first);
  });

  it('refuses a vendor the coordinator finds unprovisioned, whatever the caller claimed', async () => {
    const { flows, run } = world({ 'v-1': ['shipping-order-management'] });

    expect(await run(checkout, basket)).toMatchObject({
      failure: { _tag: 'FlowRequirementsUnmet' },
    });
    expect(flows.started).toEqual([]);
  });

  it('treats a vendor nothing is known about as one that does not ship', () => {
    expect(
      FLOW_STARTS.checkout.refusal(basket, new Map(), new Map(), TAX_RULES, NO_STANDING),
    ).toMatchObject({
      _tag: 'VendorDoesNotShip',
      vendorId: 'v-1',
    });
  });

  it('refuses a storefront seller who does not ship before anything is composed, and not a counter sale', async () => {
    const storefront = world({ 'v-1': ['stock-management'] });
    const counter = world({ 'v-1': ['stock-management'] });

    const refused = await storefront.run(checkout, basket);
    await counter.run(checkout, {
      ...basket,
      channel: { type: 'counter', id: 'ch-1', name: 'Front desk' },
    });

    expect(refused).toMatchObject({
      failure: { _tag: 'VendorDoesNotShip', vendorId: 'v-1' },
    });
    expect(storefront.flows.started).toEqual([]);
    expect(counter.flows.started).toHaveLength(1);
  });

  it('starts a payment-link checkout in the window configured, for a seller who takes links', async () => {
    const { flows, run } = world({ 'v-1': [...PROVISIONED, 'link'] });
    const byLink = {
      ...basket,
      vendors: basket.vendors.map(part => ({
        ...part,
        paymentMethod: 'link',
      })),
      // The caller's window is never the one that runs.
      paymentWindowMs: 1,
    };

    await run(checkout, byLink);

    const steps = flows.started[0]?.stages.flatMap(stage => stage.steps);
    expect(
      steps?.find(step => step.ref === 'order.await-payment@1')?.parameters,
    ).toMatchObject({ paymentWindowMs: DIALS.paymentWindowMs });
  });

  it('refuses a seller the operator suspended, before anything is composed (ADR 0097)', async () => {
    const { flows, run } = world({ 'v-1': [...PROVISIONED, 'suspended'] });

    expect(await run(checkout, basket)).toMatchObject({
      failure: { _tag: 'VendorSuspended', vendorId: 'v-1' },
    });
    expect(flows.started).toEqual([]);
  });

  it('refuses an offering the operator holds, before anything is composed (ADR 0099)', async () => {
    const offeringId = String(
      (basket.vendors[0]?.lines[0] as { offeringId: string }).offeringId,
    );
    const { flows, run } = world({ 'v-1': PROVISIONED }, [offeringId]);

    expect(await run(checkout, basket)).toMatchObject({
      failure: { _tag: 'OfferingHeld', offeringId },
    });
    expect(flows.started).toEqual([]);
  });

  it('refuses a link to a seller who takes none, before anything is composed', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const refused = await run(checkout, {
      ...basket,
      vendors: basket.vendors.map(part => ({
        ...part,
        paymentMethod: 'link',
      })),
    });

    expect(refused).toMatchObject({
      failure: { _tag: 'VendorDoesNotTakeLinks', vendorId: 'v-1' },
    });
    expect(flows.started).toEqual([]);
  });

  it.each([
    ['no body', undefined],
    ['a list', []],
    ['a basket with no vendors', { ...basket, vendors: 'none' }],
    [
      'a basket whose vendors are not parts',
      { ...basket, vendors: ['v-1', { paymentMethod: 'card' }] },
    ],
  ])('refuses %s as an invalid start', async (_label, payload) => {
    const { run } = world();

    expect(await run(checkout, payload)).toMatchObject({
      failure: { _tag: 'Invalid' },
    });
  });

  it('holds no shipment for a vendor that ships nothing, whatever the order said', async () => {
    const { flows, run } = world({ 'v-1': ['stock-management'] });

    await run(cancellation, {
      orderId: 'ord-1',
      vendorId: 'v-1',
      paymentMethod: 'card',
      lines: [{ offeringId: 'o-1', name: 'Lámpara', unit: 'UN', quantity: 1 }],
      shipped: true,
    });

    expect(
      flows.started[0]?.stages.flatMap(stage =>
        stage.steps.map(step => step.ref),
      ),
    ).not.toContain('fulfilment.hold@2');
  });

  it('refuses a cancellation that names no vendor', async () => {
    const { run } = world();

    expect(await run(cancellation, { orderId: 'ord-1' })).toMatchObject({
      failure: { _tag: 'Invalid' },
    });
  });

  it('starts a cancellation from the order it names and the vendor it verified', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(cancellation, {
      orderId: 'ord-1',
      vendorId: 'v-1',
      paymentMethod: 'cod',
      lines: [{ offeringId: 'o-1', name: 'Lámpara', unit: 'UN', quantity: 1 }],
      shipped: true,
    });

    expect(answer).toMatchObject({ _tag: 'Success' });
    expect(flows.started[0]?.recipe).toBe('cancellation');
    expect(flows.started[0]?.stages[0]?.steps[0]?.ref).toBe(
      'fulfilment.hold@2',
    );
    expect(flows.started[0]?.stages[0]?.steps[0]?.segment).toMatchObject({
      entitlements: PROVISIONED,
    });
  });

  it('starts a return from the order and return it names, and the vendor it verified', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(returnStart, {
      returnId: 'ret-1',
      orderId: 'ord-1',
      orderNumber: 'ABCD-EFGH',
      vendorId: 'v-1',
      paymentMethod: 'card',
      amount: 1000,
      currency: 'GTQ',
      reason: '',
      recordedBy: 'staff-1',
      recordedAt: '2026-11-30T12:00:00.000Z',
      lines: [
        {
          itemIndex: 0,
          offeringId: 'o-1',
          name: 'Lámpara',
          unit: 'UN',
          quantity: 1,
          prior: 0,
          amount: 1000,
          taxableBase: 893,
          taxAmount: 107,
        },
      ],
      entitlements: ['everything'],
      mode: 'pickup',
      // The caller's window is overwritten by the coordinator's dial.
      awaitPickupMs: 1,
    });

    expect(answer).toMatchObject({ _tag: 'Success' });
    expect(flows.started[0]?.recipe).toBe('return');
    const wait = flows.started[0]?.stages
      .flatMap(stage => stage.steps)
      .find(step => step.ref === 'fulfilment.await-pickup@1');
    expect(wait?.parameters).toMatchObject({ timeoutMs: 1_209_600_000 });
    // A start naming no vendor is verified against none.
    const unknown = world();
    await unknown.run(returnStart, { orderId: 'ord-1' });
    expect(flows.started[0]?.stages[0]?.steps[0]?.ref).toBe(
      'order.claim-return@1',
    );
    expect(flows.started[0]?.stages[0]?.steps[0]?.segment).toMatchObject({
      entitlements: PROVISIONED,
    });
  });

  it('starts a delivery in the windows configured, whatever the caller said', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(delivery, {
      shippingOrderId: 'ord-1',
      orderId: 'ord-1',
      groupId: 'grp-1',
      vendorId: 'v-1',
      paymentMethod: 'cod',
      amountDue: 1000,
      taxableBase: 893,
      taxAmount: 107,
      taxRegime: 'general',
      currency: 'GTQ',
      lines: [{ offeringId: 'o-1', name: 'Lámpara', unit: 'UN', quantity: 1 }],
      // A caller that could set these would decide when a delivery gives up.
      awaitDeliveryMs: 1,
      awaitReturnMs: 1,
      entitlements: ['everything'],
    });

    expect(answer).toMatchObject({ _tag: 'Success' });
    const [slip] = flows.started;
    expect(slip?.recipe).toBe('delivery');
    const wait = slip?.stages[1]?.steps[0];
    expect(wait?.parameters).toMatchObject({
      timeoutMs: DIALS.awaitDeliveryMs,
    });
    expect(wait?.segment?.entitlements).toEqual(PROVISIONED);
  });

  it('refuses a delivery that names no vendor', async () => {
    const { run } = world();

    expect(await run(delivery, { shippingOrderId: 'ord-1' })).toMatchObject({
      failure: { _tag: 'Invalid' },
    });
  });
});

describe('the checkout start’s fiscal facts', () => {
  const start = {
    channel: { type: 'counter' },
    vendors: [
      {
        vendorId: 'v-1',
        paymentMethod: 'cash',
        lines: [
          {
            offeringId: 'o-1',
            saleUnit: 'UN',
            amount: 1120,
            pricePer: 1,
            quantity: 1,
            currency: 'GTQ',
          },
        ],
      },
    ],
  };
  const sellers = new Map([['v-1', sellerWith([])]]);

  it('refuses a buyer whose NIT does not validate before composing anything', () => {
    const refused = FLOW_STARTS.checkout.refusal?.(
      { ...start, buyerTax: { idType: 'nit', taxId: '1', name: 'A' } },
      new Map(),
      new Map(),
      TAX_RULES, NO_STANDING);
    expect(refused?.code).toBe('invalid');
  });

  it('states each part’s tax and the buyer, and leaves an invalid buyer out', () => {
    const state = (input: Record<string, unknown>) =>
      FLOW_STARTS.checkout.state(
        input,
        new Map(),
        'flow-1',
        DIALS,
        sellers,
        TAX_RULES,
      ) as { buyerTax?: unknown; vendors: Array<Record<string, unknown>> };
    const stated = state(start);
    expect(stated.buyerTax).toEqual({ idType: 'cf', taxId: 'CF', name: '' });
    expect(stated.vendors[0]).toMatchObject({
      taxAmount: 120,
      netAmount: 1000,
    });
    expect(
      state({ ...start, buyerTax: { idType: 'nit', taxId: '1' } }).buyerTax,
    ).toBeUndefined();
  });
});

describe('an adjustment’s start (ADR 0092 §4)', () => {
  const adjustment = (taxRegime: unknown = 'general') => ({
    orderId: 'ord-1',
    adjustmentId: 'adj-1',
    vendorId: 'v-1',
    groupId: 'g-1',
    currency: 'GTQ',
    taxRegime,
    linesRevision: 0,
    lines: [
      {
        itemIndex: 0,
        quantity: 2370,
        lineTotal: 9480,
        taxTreatment: 'taxed',
        moved: {
          offeringId: 'cable',
          unit: 'M',
          reference: 'g-1:cable',
          from: 2500,
        },
      },
      { itemIndex: 1, quantity: 1, lineTotal: 5000, taxTreatment: 'exempt' },
    ],
    // A caller's document never survives: the coordinator taxes it.
    document: { lines: [], netAmount: 0, taxAmount: 0, totalAmount: 1 },
  });

  it('re-taxes the whole document under the seller’s regime', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(adjustmentStart, adjustment());
    const apply = flows.started[0]?.stages
      .flatMap(stage => stage.steps)
      .find(step => step.ref === 'order.apply-adjustment@1');

    expect(answer).toMatchObject({ _tag: 'Success' });
    expect(flows.started[0]?.recipe).toBe('adjustment');
    expect(apply?.parameters).toMatchObject({
      netAmount: 13464,
      taxAmount: 1016,
      totalAmount: 14480,
      lines: [
        { itemIndex: 0, taxableBase: 8464, taxAmount: 1016, taxRate: 1200 },
        { itemIndex: 1, taxableBase: 5000, taxAmount: 0, taxRate: 0 },
      ],
    });
  });

  it('refuses a regime it holds no rule for, or a document with no line it can read', async () => {
    const { run } = world({ 'v-1': PROVISIONED });

    const unknown = await run(adjustmentStart, adjustment('elsewhere'));
    const unreadable = await run(adjustmentStart, {
      ...adjustment(),
      lines: [{ itemIndex: 0, lineTotal: 1.5, taxTreatment: 'taxed' }, 'x'],
    });
    const none = await run(adjustmentStart, { ...adjustment(), lines: 'x' });

    // A vendor the projection holds no entitlement for resizes no hold.
    const unprovisioned = await world().run(adjustmentStart, adjustment());
    // A start naming no vendor is verified against none, then refused whole.
    const { vendorId: _vendor, ...nameless } = adjustment();
    const anonymous = await world().run(adjustmentStart, nameless);

    expect(unprovisioned).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'FlowRequirementsUnmet' },
    });
    for (const refused of [unknown, unreadable, none, anonymous])
      expect(refused).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'Invalid' },
      });
  });
});

describe('a storefront sale on account (ADR 0093 §4)', () => {
  const onAccount = (buyerToken?: string, extra: object = {}) => ({
    ...basket,
    vendors: [{ ...basket.vendors[0], paymentMethod: 'account' }],
    ...(buyerToken === undefined ? {} : { buyerToken }),
    ...extra,
  });
  const startOf = (slip: Slip | undefined) =>
    slip?.stages
      .flatMap(stage => stage.steps)
      .find(step => step.step.endsWith('order.write'))?.parameters;

  it('names the verified buyer and their customer, at the customer’s price, and journals no token', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    const answer = await run(
      checkout,
      onAccount('token-ana', { buyerId: 'party-someone-else' }),
    );

    expect(answer._tag).toBe('Success');
    const [slip] = flows.started;
    expect(startOf(slip)).toMatchObject({
      buyerId: 'party-ana',
      customerId: 'k-ana',
      customerName: 'Ana López',
      items: [
        expect.objectContaining({
          amount: 400,
          priceSource: 'customer',
          lineTotal: 400,
        }),
      ],
    });
    expect(JSON.stringify(slip)).not.toContain('token-ana');
    const charge = slip?.stages
      .flatMap(stage => stage.steps)
      .find(step => step.step.endsWith('sales.charge-account'));
    expect(charge?.parameters).toMatchObject({
      customerId: 'k-ana',
      partyId: 'party-ana',
    });
  });

  it('drops the volume tier a line no longer sells at', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });
    const tiered = onAccount('token-ana');

    await run(checkout, {
      ...tiered,
      vendors: [
        {
          ...tiered.vendors[0],
          lines: [{ ...basket.vendors[0]!.lines[0]!, tierFrom: 1 }],
        },
      ],
    });

    const [item] = (startOf(flows.started[0]) as { items: object[] }).items;
    expect(item).toMatchObject({ priceSource: 'customer' });
    expect(item).not.toHaveProperty('tierFrom');
  });

  it('keeps the storefront’s price where the customer’s is not lower', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });
    const dearer = onAccount('token-ana');
    const line = { ...basket.vendors[0]!.lines[0]!, amount: 300 };

    await run(checkout, {
      ...dearer,
      vendors: [{ ...dearer.vendors[0], lines: [line] }],
      totals: [{ currency: 'GTQ', amount: 300 }],
    });

    expect(startOf(flows.started[0])).toMatchObject({
      items: [expect.objectContaining({ amount: 300, lineTotal: 300 })],
    });
  });

  it('refuses credit to an anonymous or unlinked buyer, and a token that does not verify', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED, 'v-2': PROVISIONED });
    const failureOf = async (payload: unknown) => {
      const answer = await run(checkout, payload);
      return answer._tag === 'Failure'
        ? (answer.failure as { _tag: string })._tag
        : 'Success';
    };

    expect(await failureOf(onAccount())).toBe('BuyerNotLinked');
    expect(
      await failureOf({
        ...onAccount('token-ana'),
        vendors: [{ ...onAccount().vendors[0], vendorId: 'v-2' }],
      }),
    ).toBe('BuyerNotLinked');
    expect(await failureOf(onAccount('forged'))).toBe('Unauthenticated');
    expect(await failureOf(onAccount('token-partyless'))).toBe(
      'Unauthenticated',
    );
    // An office session forwarded as a buyer's is no buyer at all.
    expect(await failureOf(onAccount('token-office'))).toBe('Unauthenticated');
    expect(flows.started).toHaveLength(0);
  });

  it('leaves a malformed part on account for the start’s decoding to refuse', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });
    for (const lines of ['none', ['not a line']]) {
      const answer = await run(checkout, {
        ...onAccount('token-ana'),
        vendors: [{ ...onAccount().vendors[0], lines }],
      });
      expect(answer._tag).toBe('Failure');
    }
    expect(flows.started).toHaveLength(0);
  });

  it('drops a customer the caller named on a part that does not buy on account', async () => {
    const { flows, run } = world({ 'v-1': PROVISIONED });

    await run(checkout, {
      ...basket,
      buyerToken: 'token-ana',
      vendors: [{ ...basket.vendors[0], customer: { id: 'k-x', name: 'X' } }],
    });

    expect(startOf(flows.started[0])).not.toHaveProperty('customerId');
    expect(startOf(flows.started[0])).toMatchObject({ buyerId: 'party-ana' });
  });
});
