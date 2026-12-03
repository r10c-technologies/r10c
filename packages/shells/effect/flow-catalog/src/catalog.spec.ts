import {
  compose,
  enumerateCompositions,
  expectAllCompositionsValid,
} from '@entifix/business/compose';
import {
  catalogDocument,
  type Slip,
  slipSteps,
  validateSlip,
} from '@entifix/business/flow';
import { verifiedContext } from '@entifix/business/verified';
import { Effect, Schema } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  adjustmentRecipe,
  type AdjustmentStart,
  cancellationRecipe,
  type CancellationStart,
  checkoutRecipe,
  CheckoutStart,
  confirmedAnswerOf,
  deliveryCorrelation,
  deliveryRecipe,
  type DeliveryStart,
  FLOW_RECIPES,
  flowCatalog,
  paymentCorrelation,
  returnRecipe,
  type ReturnStart,
} from './catalog.js';

/** A vendor provisioned for everything a checkout's steps require. */
const PROVISIONED = ['stock-management', 'shipping-order-management'];

/**
 * The coordinator's own context: a crossing caller holds no entitlement, which
 * is exactly a storefront buyer's case — what a step requires comes from the
 * vendors' segments, never from whoever asked.
 */
const coordinator = verifiedContext({
  entitlements: [],
  roles: [],
  flags: [],
  config: {},
});

const OPTIONS = { flowId: 'f', composedAt: '2026-10-28T00:00:00.000Z' };

const line = (offeringId: string) => ({
  offeringId,
  name: `Name of ${offeringId}`,
  specificationId: `spec-${offeringId}`,
  specificationVersion: 2,
  saleUnit: 'UN' as const,
  quantity: 2,
  amount: 500,
  pricePer: 1 as const,
  // As the coordinator states it: `lineTotal` over the line's terms.
  lineTotal: 1000,
  currency: 'GTQ',
});

const part = (
  vendorId: string,
  paymentMethod: 'card' | 'cash' | 'cod' | 'link' | 'account',
  entitlements: readonly string[] = PROVISIONED,
) => ({
  vendorId,
  paymentMethod,
  lines: [line(`${vendorId}-o-1`)],
  entitlements,
});

/** A storefront buyer's contact; a counter sale names none (ADR 0076 §3). */
const CONTACT = {
  name: 'Ana López',
  phone: '+50255551234',
  email: 'ana@correo.com',
  destination: {
    departamento: '01',
    municipio: '0108',
    zona: 4,
    addressLine: '5a avenida 12-34',
  },
};

/** The payment window and its grace the coordinator states, in ms. */
const WINDOW = 172_800_000;
const GRACE = 3_600_000;

const checkout = (
  channel: 'storefront' | 'counter',
  vendors: CheckoutStart['vendors'],
): CheckoutStart => ({
  groupId: 'f',
  channel:
    channel === 'counter'
      ? { type: 'counter', id: 'ch-1', name: 'Front desk' }
      : { type: 'storefront' },
  vendors,
  totals: [{ currency: 'GTQ', amount: 1000 * vendors.length }],
  capabilityDigest: 'cap',
  cancelDigest: 'cancel',
  paymentWindowMs: WINDOW,
  paymentGraceMs: GRACE,
  ...(channel === 'storefront' ? { contact: CONTACT, locale: 'es' } : {}),
});

/** The ten checkouts the marketplace sells through (#486, ADR 0081, ADR 0088, ADR 0093). */
const CHECKOUTS = [
  {
    label: 'storefront, card only',
    value: checkout('storefront', [part('v-1', 'card'), part('v-2', 'card')]),
  },
  {
    label: 'storefront, cash on delivery only',
    value: checkout('storefront', [part('v-1', 'cod'), part('v-2', 'cod')]),
  },
  {
    label: 'storefront, mixed',
    value: checkout('storefront', [part('v-1', 'card'), part('v-2', 'cod')]),
  },
  {
    label: 'counter, cash',
    value: checkout('counter', [part('v-1', 'cash')]),
  },
  {
    label: 'counter, card',
    value: checkout('counter', [part('v-1', 'card')]),
  },
  {
    label: 'storefront, payment link only',
    value: checkout('storefront', [part('v-1', 'link')]),
  },
  {
    label: 'storefront, card and payment link',
    value: checkout('storefront', [part('v-1', 'card'), part('v-2', 'link')]),
  },
  {
    label: 'counter, payment link',
    value: checkout('counter', [part('v-1', 'link')]),
  },
  {
    label: 'storefront, on account for a signed-in buyer',
    value: {
      ...checkout('storefront', [
        { ...part('v-1', 'account'), customer: { id: 'k-2', name: 'Ana' } },
        part('v-2', 'card'),
      ]),
      buyerId: 'party-ana',
    },
  },
  {
    label: 'counter, on account',
    value: checkout('counter', [
      {
        ...part('v-1', 'account'),
        customer: { id: 'k-1', name: 'Ferretería Sol' },
      },
    ]),
  },
];

const composed = (start: CheckoutStart) =>
  Effect.runSync(
    compose(checkoutRecipe, flowCatalog, coordinator, start, OPTIONS),
  );

const refsOf = (slip: Slip) => slipSteps(slip).map(step => step.step);

describe('the checkout recipe', () => {
  describe('a sale on account (ADR 0088)', () => {
    const onAccount = CHECKOUTS.at(-1)?.value as CheckoutStart;

    it('charges the account before the commit point, captures nothing, and records the payment before confirming', () => {
      const steps = refsOf(composed(onAccount));
      const at = (name: string) => steps.findIndex(step => step.endsWith(name));

      expect(steps.some(step => step.endsWith('payment.capture'))).toBe(false);
      expect(at('sales.charge-account')).toBeGreaterThan(at('order.write'));
      expect(at('sales.charge-account')).toBeLessThan(at('flow.commit'));
      expect(at('payment.record-account')).toBeGreaterThan(at('stock.convert'));
      expect(at('payment.record-account')).toBeLessThan(at('order.confirm'));
    });

    it('refuses a sale on account with nobody named', () => {
      const decode = Schema.decodeUnknownExit(CheckoutStart);

      expect(decode(checkout('counter', [part('v-1', 'account')]))._tag).toBe(
        'Failure',
      );
      expect(decode(onAccount)._tag).toBe('Success');
    });

    it('names a customer on the storefront only for a signed-in buyer on account (ADR 0093 §4)', () => {
      const decode = Schema.decodeUnknownExit(CheckoutStart);
      const linked = CHECKOUTS.at(-2)?.value as CheckoutStart;
      const { buyerId: _anonymous, ...anonymous } = linked;

      expect(decode(linked)._tag).toBe('Success');
      expect(decode(anonymous)._tag).toBe('Failure');
      // A card part never carries a vendor's customer on the storefront.
      expect(
        decode({
          ...checkout('storefront', [
            { ...part('v-1', 'card'), customer: { id: 'k-1', name: 'Sol' } },
          ]),
          buyerId: 'party-ana',
        })._tag,
      ).toBe('Failure');
    });

    it('charges a storefront sale on account with the verified buyer, and the till with none', () => {
      const linked = CHECKOUTS.at(-2)?.value as CheckoutStart;
      const chargeOf = (start: CheckoutStart) =>
        slipSteps(composed(start)).find(step =>
          step.step.endsWith('sales.charge-account'),
        )?.parameters;

      expect(chargeOf(linked)).toMatchObject({
        customerId: 'k-2',
        partyId: 'party-ana',
      });
      expect(chargeOf(onAccount)).toMatchObject({ customerId: 'k-1' });
      expect(chargeOf(onAccount)).not.toHaveProperty('partyId');
    });
  });

  it('composes all ten checkouts for the coordinator, from the vendors’ entitlements', () => {
    const outcomes = enumerateCompositions(checkoutRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: CHECKOUTS,
    });

    expect(() => expectAllCompositionsValid(outcomes)).not.toThrow();
    expect(outcomes.map(outcome => outcome.outcome)).toEqual(
      Array(CHECKOUTS.length).fill('composed'),
    );
  });

  it('refuses, as unmet, a vendor not provisioned for stock', () => {
    const outcomes = enumerateCompositions(checkoutRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        {
          label: 'an unprovisioned vendor',
          value: checkout('storefront', [part('v-1', 'card', [])]),
        },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['unmet']);
  });

  it('runs a mixed basket around one capture of the card vendor’s share', () => {
    const slip = composed(CHECKOUTS[2]!.value);

    expect(refsOf(slip)).toEqual([
      'order.open-group',
      'v-1/card:v-1-o-1:stock.reserve',
      'v-1/card:order.write',
      'v-2/cod:payment.cod-eligible',
      'v-2/cod:v-2-o-1:stock.reserve',
      'v-2/cod:order.write',
      'payment.capture',
      'v-1/card:v-1-o-1:stock.convert',
      'v-1/card:order.confirm',
      'v-1/card:fulfilment.open',
      'v-2/cod:v-2-o-1:stock.convert',
      'v-2/cod:order.confirm',
      'v-2/cod:fulfilment.open',
      'order.notify-buyer',
    ]);
    const capture = slipSteps(slip).find(
      step => step.step === 'payment.capture',
    );
    expect(capture?.parameters).toEqual({
      currency: 'GTQ',
      paymentMethod: 'card',
      shares: [{ vendorId: 'v-1', amount: 1000 }],
    });
    const shipment = slipSteps(slip).find(
      step => step.step === 'v-2/cod:fulfilment.open',
    );
    expect(shipment?.parameters).toMatchObject({
      organizationId: 'v-2',
      paymentMethod: 'cod',
      amountDue: 1000,
    });
    expect(slip.audience).toEqual([
      { kind: 'flow', id: 'f', digest: 'cap' },
      { kind: 'organization', id: 'v-1' },
      { kind: 'organization', id: 'v-2' },
    ]);
  });

  it('commits a link segment, then waits on its seller and branches on the answer', () => {
    const slip = composed(CHECKOUTS[6]!.value);

    expect(refsOf(slip)).toEqual([
      'order.open-group',
      'v-1/card:v-1-o-1:stock.reserve',
      'v-1/card:order.write',
      'v-2/link:v-2-o-1:stock.reserve',
      'v-2/link:order.write',
      'payment.capture',
      'v-1/card:v-1-o-1:stock.convert',
      'v-1/card:order.confirm',
      'v-1/card:fulfilment.open',
      'v-2/link:order.await-payment',
      'order.notify-buyer',
      'v-2/link:order.payment-decision',
      'v-2/link:payment.record-confirmation',
      'v-2/link:v-2-o-1:stock.convert',
      'v-2/link:order.confirm',
      'v-2/link:fulfilment.open-confirmed',
      'v-2/link:v-2-o-1:stock.release',
    ]);
    const step = (name: string) =>
      slipSteps(slip).find(candidate => candidate.step === name);
    // The capture takes the card seller's share alone.
    expect(step('payment.capture')?.parameters).toMatchObject({
      shares: [{ vendorId: 'v-1', amount: 1000 }],
    });
    // The hold outlives the decision: window + 2 × grace.
    expect(step('v-2/link:v-2-o-1:stock.reserve')?.parameters).toMatchObject({
      holdSeconds: (WINDOW + 2 * GRACE) / 1000,
    });
    expect(
      step('v-1/card:v-1-o-1:stock.reserve')?.parameters,
    ).not.toHaveProperty('holdSeconds');
    // Each hold is named by its group and line, for an adjustment to find
    // it again from the order (ADR 0092 §4).
    expect(step('v-1/card:v-1-o-1:stock.reserve')?.parameters).toMatchObject({
      reference: 'f:v-1-o-1',
    });
    expect(step('v-2/link:order.await-payment')?.parameters).toMatchObject({
      paymentWindowMs: WINDOW,
    });
    expect(step('v-2/link:order.payment-decision')?.parameters).toMatchObject({
      correlation: paymentCorrelation('f', 'v-2'),
      timeoutMs: WINDOW + GRACE,
      onTimeout: 'strand',
    });
    // The seller's money is recorded as a `link` payment for that one order,
    // under the authorization number the wait is answered with (ADR 0081 §2).
    expect(step('v-2/link:payment.record-confirmation')?.guard).toEqual({
      wait: 'v-2/link:order.payment-decision',
      outcomes: ['confirmed'],
    });
    expect(
      step('v-2/link:payment.record-confirmation')?.parameters,
    ).toMatchObject({ groupId: 'f', vendorId: 'v-2', tender: 'link' });
    // Every amount after the wait is the order as confirmed, never the start's
    // (ADR 0092 §5): the wait binds them, so none is pinned here.
    for (const pinned of ['amount', 'taxableBase', 'taxAmount'])
      expect(
        step('v-2/link:payment.record-confirmation')?.parameters,
      ).not.toHaveProperty(pinned);
    expect(
      step('v-2/link:fulfilment.open-confirmed')?.parameters,
    ).not.toHaveProperty('lines');
    expect(step('v-2/link:order.confirm')?.guard).toEqual({
      wait: 'v-2/link:order.payment-decision',
      outcomes: ['confirmed'],
    });
    expect(step('v-2/link:v-2-o-1:stock.release')?.guard).toEqual({
      wait: 'v-2/link:order.payment-decision',
      outcomes: ['cancelled'],
    });
  });

  it('passes flow.commit for a basket paid by link alone', () => {
    const refs = refsOf(composed(CHECKOUTS[5]!.value));

    expect(refs).toContain('flow.commit');
    expect(refs).not.toContain('payment.capture');
  });

  it('hands a counter link sale over once it is paid', () => {
    const refs = refsOf(composed(CHECKOUTS[7]!.value));

    expect(refs.slice(-4)).toEqual([
      'v-1/link:order.confirm',
      'v-1/link:order.mark-dispatched',
      'v-1/link:order.close',
      'v-1/link:v-1-o-1:stock.release',
    ]);
  });

  it('refuses a link checkout that states no payment window', () => {
    const decode = Schema.decodeUnknownExit(CheckoutStart);
    const { paymentWindowMs: _window, ...unstated } = CHECKOUTS[5]!.value;
    const {
      paymentWindowMs: _w,
      paymentGraceMs: _g,
      ...card
    } = CHECKOUTS[0]!.value;

    expect(decode(unstated)._tag).toBe('Failure');
    expect(decode(card)._tag).toBe('Success');
  });

  it('passes flow.commit for a basket all on delivery, and takes no money', () => {
    const refs = refsOf(composed(CHECKOUTS[1]!.value));

    expect(refs).toContain('flow.commit');
    expect(refs).not.toContain('payment.capture');
  });

  it('hands a counter sale over rather than shipping it', () => {
    const slip = composed(CHECKOUTS[3]!.value);

    expect(refsOf(slip).slice(-5)).toEqual([
      'payment.capture',
      'v-1/cash:v-1-o-1:stock.convert',
      'v-1/cash:order.confirm',
      'v-1/cash:order.mark-dispatched',
      'v-1/cash:order.close',
    ]);
    expect(refsOf(slip)).not.toContain('order.notify-buyer');
    expect(
      slipSteps(slip).find(step => step.step === 'v-1/cash:order.write')
        ?.parameters,
    ).toMatchObject({
      channel: { type: 'counter', id: 'ch-1', name: 'Front desk' },
    });
  });

  it('opens no shipment for a vendor not provisioned to ship', () => {
    const refs = refsOf(
      composed(
        checkout('storefront', [part('v-1', 'card', ['stock-management'])]),
      ),
    );

    expect(refs.some(ref => ref.endsWith('fulfilment.open'))).toBe(false);
  });

  it('reaches a signed-in buyer, and opens a group with no cancel digest when none was sent', () => {
    const { cancelDigest: _dropped, ...noDigest } = CHECKOUTS[0]!.value;
    const slip = composed({ ...noDigest, buyerId: 'party-1' });

    expect(slip.audience).toContainEqual({ kind: 'party', id: 'party-1' });
    expect(slipSteps(slip)[0]?.parameters).toEqual({
      id: 'f',
      totals: [{ currency: 'GTQ', amount: 2000 }],
      contact: CONTACT,
      locale: 'es',
      buyerId: 'party-1',
    });
    expect(
      slipSteps(slip).find(step => step.step === 'v-1/card:order.write')
        ?.parameters,
    ).toMatchObject({ buyerId: 'party-1' });
  });

  it('requires a storefront buyer’s contact, and none at a counter', () => {
    const { contact: _dropped, ...noContact } = CHECKOUTS[0]!.value;
    const decode = Schema.decodeUnknownExit(CheckoutStart);

    expect(decode(noContact)._tag).toBe('Failure');
    expect(decode(checkout('counter', [part('v-1', 'card')]))._tag).toBe(
      'Success',
    );
  });

  it('opens the shipment with who receives it, where, and the order’s number, never the email', () => {
    const slip = composed(CHECKOUTS[0]!.value);
    const open = slipSteps(slip).find(
      step => step.step === 'v-1/card:fulfilment.open',
    );

    expect(open?.parameters).toMatchObject({
      destination: {
        name: CONTACT.name,
        phone: CONTACT.phone,
        destination: CONTACT.destination,
      },
    });
    expect(JSON.stringify(open?.parameters)).not.toContain(CONTACT.email);
  });

  it('writes each line under the name and version it was sold as, into the order and the shipment (#582)', () => {
    const start = CHECKOUTS[0]!.value;
    const slip = composed(start);
    const step = (ref: string) =>
      slipSteps(slip).find(entry => entry.step === `v-1/card:${ref}`)
        ?.parameters as { items?: unknown[]; lines?: unknown[] } | undefined;

    const sold = { offeringId: 'v-1-o-1', name: 'Name of v-1-o-1' };
    expect(step('order.write')?.items).toEqual([
      expect.objectContaining({
        ...sold,
        // The version it was sold under, so nothing on the line is resolved
        // by reference after placement (ADR 0079 §3).
        specificationId: 'spec-v-1-o-1',
        specificationVersion: 2,
      }),
    ]);
    expect(step('fulfilment.open')?.lines).toEqual([
      { ...sold, unit: 'UN', quantity: 2 },
    ]);
    // The slip is composed from the start alone: nothing reads the projection
    // again, so a rename after the checkout reaches neither write.
  });

  it('refuses a line that names nothing it was sold as', () => {
    const decode = Schema.decodeUnknownExit(CheckoutStart);
    const unnamed: Partial<ReturnType<typeof line>> = line('v-1-o-1');
    delete unnamed.name;
    const start = checkout('counter', [part('v-1', 'card')]);

    // Decoded as the coordinator receives it: an unknown body.
    expect(
      decode({ ...start, vendors: [{ ...start.vendors[0], lines: [unnamed] }] })
        ._tag,
    ).toBe('Failure');
  });

  it('holds a vendor whose entitlements nobody stated to none', () => {
    const { entitlements: _none, ...unstated } = part('v-1', 'card');
    const outcomes = enumerateCompositions(checkoutRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        { label: 'unstated', value: checkout('storefront', [unstated]) },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['unmet']);
  });

  // The rule that keeps a conversion compensable: planted, it must fail.
  it('refuses a conversion planted before the commit point', () => {
    const slip = composed(CHECKOUTS[0]!.value);
    const [group, place, pay, ...rest] = slip.stages;
    const conversion = rest[0]!.steps[0]!;
    const planted: Slip = {
      ...slip,
      stages: [
        group!,
        { ...place!, steps: [...place!.steps, conversion] },
        pay!,
        ...rest,
      ],
    };

    expect(
      validateSlip(planted, flowCatalog, { context: coordinator }).map(
        violation => violation.tag,
      ),
    ).toContain('RetriableBeforeCommit');
  });
});

describe('a presentation in a basket (ADR 0082 §7)', () => {
  /** Two 100 m rolls drawing on the cable, beside 3.5 m of it loose. */
  const roll = {
    ...line('roll'),
    stockOfferingId: 'cable',
    stockUnit: 'M' as const,
    stockQuantity: 200_000,
  };
  const loose = { ...line('cable'), saleUnit: 'M' as const, quantity: 3500 };
  const basket = checkout('storefront', [
    { ...part('v-1', 'card'), lines: [roll, loose] },
  ]);

  it('composes, reserving both lines on the base, each under its own key', () => {
    const slip = composed(basket);
    const reserves = slipSteps(slip).filter(step =>
      step.step.endsWith(':stock.reserve'),
    );

    expect(reserves.map(step => [step.step, step.parameters])).toEqual([
      [
        'v-1/card:roll:stock.reserve',
        expect.objectContaining({
          offeringId: 'cable',
          unit: 'M',
          quantity: 200_000,
        }),
      ],
      [
        'v-1/card:cable:stock.reserve',
        expect.objectContaining({
          offeringId: 'cable',
          unit: 'M',
          quantity: 3500,
        }),
      ],
    ]);
  });

  it('opens a shipment whose line keeps what it took', () => {
    const shipment = slipSteps(composed(basket)).find(
      step => step.step === 'v-1/card:fulfilment.open',
    );

    expect((shipment?.parameters as { lines: unknown[] }).lines[0]).toEqual({
      offeringId: 'roll',
      name: 'Name of roll',
      unit: 'UN',
      quantity: 2,
      stockOfferingId: 'cable',
      stockUnit: 'M',
      stockQuantity: 200_000,
    });
  });
});

describe('a kit in a basket (ADR 0086)', () => {
  /** Two kits of a case and two films, beside one case sold loose. */
  const kitComponents = [
    {
      offeringId: 'case',
      quantity: 1,
      stockOfferingId: 'case',
      stockUnit: 'UN' as const,
      stockQuantity: 2,
    },
    {
      offeringId: 'film',
      quantity: 2,
      stockOfferingId: 'film',
      stockUnit: 'UN' as const,
      stockQuantity: 4,
    },
  ];
  const kit = { ...line('kit'), kitComponents };
  const basket = checkout('storefront', [
    { ...part('v-1', 'card'), lines: [kit, line('case')] },
  ]);

  it('composes one hold per component, each under the kit’s key, beside the loose one', () => {
    const reserves = slipSteps(composed(basket)).filter(step =>
      step.step.endsWith(':stock.reserve'),
    );

    expect(reserves.map(step => [step.step, step.parameters])).toEqual([
      [
        'v-1/card:kit~case:stock.reserve',
        expect.objectContaining({
          offeringId: 'case',
          unit: 'UN',
          quantity: 2,
        }),
      ],
      [
        'v-1/card:kit~film:stock.reserve',
        expect.objectContaining({
          offeringId: 'film',
          unit: 'UN',
          quantity: 4,
        }),
      ],
      [
        'v-1/card:case:stock.reserve',
        expect.objectContaining({ offeringId: 'case', unit: 'UN' }),
      ],
    ]);
  });

  it('opens a shipment whose line lists what the kit holds', () => {
    const shipment = slipSteps(composed(basket)).find(
      step => step.step === 'v-1/card:fulfilment.open',
    );

    expect((shipment?.parameters as { lines: unknown[] }).lines[0]).toEqual(
      expect.objectContaining({ offeringId: 'kit', kitComponents }),
    );
  });

  it('puts every component back when the order is cancelled', () => {
    const start = {
      ...cancellation('card', false),
      lines: [
        { offeringId: 'kit', unit: 'UN' as const, quantity: 2, kitComponents },
      ],
    };
    const restores = slipSteps(
      Effect.runSync(
        compose(cancellationRecipe, flowCatalog, coordinator, start, OPTIONS),
      ),
    ).filter(step => step.step.endsWith(':stock.restore'));

    expect(restores.map(step => step.step)).toEqual([
      'v-1/card:kit~case:stock.restore',
      'v-1/card:kit~film:stock.restore',
    ]);
    expect(restores[1]?.parameters).toMatchObject({
      offeringId: 'film',
      quantity: 4,
      cause: 'cancellation',
    });
  });

  it('refuses a part that names one offering on two lines, whose holds would share a key', () => {
    const decode = Schema.decodeUnknownExit(CheckoutStart);
    const twice = checkout('storefront', [
      { ...part('v-1', 'card'), lines: [line('case'), line('case')] },
    ]);

    expect(decode(twice)._tag).toBe('Failure');
    expect(decode(basket)._tag).toBe('Success');
  });
});

const cancellation = (
  paymentMethod: CancellationStart['paymentMethod'],
  shipped: boolean,
): CancellationStart => ({
  orderId: 'ord-1',
  vendorId: 'v-1',
  paymentMethod,
  lines: [{ offeringId: 'o-1', unit: 'UN', quantity: 2 }],
  shipped,
  entitlements: PROVISIONED,
});

describe('the cancellation recipe', () => {
  it('composes a card, a cash and a cash-on-delivery cancellation', () => {
    const outcomes = enumerateCompositions(cancellationRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        { label: 'card, shipped', value: cancellation('card', true) },
        { label: 'cash, at a counter', value: cancellation('cash', false) },
        { label: 'cod, shipped', value: cancellation('cod', true) },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(
      Array(3).fill('composed'),
    );
  });

  it('holds a cancellation whose entitlements nobody stated to none', () => {
    const { entitlements: _none, ...unstated } = cancellation('card', false);
    const outcomes = enumerateCompositions(cancellationRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [{ label: 'unstated', value: unstated }],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['unmet']);
  });

  it('holds the shipment, claims, refunds, then puts back, withdraws and closes', () => {
    const slip = Effect.runSync(
      compose(
        cancellationRecipe,
        flowCatalog,
        coordinator,
        cancellation('card', true),
        OPTIONS,
      ),
    );

    expect(refsOf(slip)).toEqual([
      'v-1/card:fulfilment.hold',
      'v-1/card:order.claim-cancel',
      'v-1/card:payment.refund',
      'v-1/card:o-1:stock.restore',
      'v-1/card:fulfilment.withdraw',
      'v-1/card:order.close',
    ]);
    expect(slipSteps(slip)[0]?.parameters).toEqual({
      orderId: 'ord-1',
      shippingOrderId: 'ord-1',
      organizationId: 'v-1',
    });
    expect(slipSteps(slip)[3]?.parameters).toEqual({
      offeringId: 'o-1',
      unit: 'UN',
      quantity: 2,
      organizationId: 'v-1',
      orderId: 'ord-1',
      cause: 'cancellation',
    });
  });

  it('puts back on the base what a presentation’s line took', () => {
    const start = {
      ...cancellation('card', false),
      lines: [
        {
          offeringId: 'roll',
          unit: 'UN' as const,
          quantity: 2,
          stockOfferingId: 'cable',
          stockUnit: 'M' as const,
          stockQuantity: 200_000,
        },
      ],
    };
    const restore = slipSteps(
      Effect.runSync(
        compose(cancellationRecipe, flowCatalog, coordinator, start, OPTIONS),
      ),
    ).find(step => step.step.endsWith(':stock.restore'));

    expect(restore?.step).toBe('v-1/card:roll:stock.restore');
    expect(restore?.parameters).toMatchObject({
      offeringId: 'cable',
      unit: 'M',
      quantity: 200_000,
    });
  });

  it('refunds nothing for cash on delivery, and holds no shipment never opened', () => {
    const refs = refsOf(
      Effect.runSync(
        compose(
          cancellationRecipe,
          flowCatalog,
          coordinator,
          cancellation('cod', false),
          OPTIONS,
        ),
      ),
    );

    expect(refs).toEqual([
      'v-1/cod:order.claim-cancel',
      'v-1/cod:flow.commit',
      'v-1/cod:o-1:stock.restore',
      'v-1/cod:order.close',
    ]);
  });
});

const delivery = (
  paymentMethod: DeliveryStart['paymentMethod'],
): DeliveryStart => ({
  shippingOrderId: 'ord-1',
  orderId: 'ord-1',
  groupId: 'grp-1',
  vendorId: 'v-1',
  paymentMethod,
  amountDue: paymentMethod === 'cod' ? 1000 : 0,
  taxableBase: 893,
  taxAmount: 107,
  taxRegime: 'general',
  currency: 'GTQ',
  lines: [{ offeringId: 'o-1', unit: 'UN', quantity: 2 }],
  entitlements: PROVISIONED,
  awaitDeliveryMs: 1_209_600_000,
  awaitReturnMs: 2_592_000_000,
});

const deliverySlip = (start: DeliveryStart) =>
  Effect.runSync(
    compose(deliveryRecipe, flowCatalog, coordinator, start, OPTIONS),
  );

describe('the delivery recipe', () => {
  it('composes a card and a cash-on-delivery delivery', () => {
    const outcomes = enumerateCompositions(deliveryRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        { label: 'card', value: delivery('card') },
        { label: 'cod', value: delivery('cod') },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual([
      'composed',
      'composed',
    ]);
  });

  it('dispatches, waits, and branches on the report into a delivered and a returned tail', () => {
    const slip = deliverySlip(delivery('cod'));

    expect(
      slipSteps(slip).map(step => [step.step, step.guard?.outcomes]),
    ).toEqual([
      ['v-1/cod:fulfilment.dispatch', undefined],
      ['v-1/cod:order.mark-shipped', undefined],
      ['v-1/cod:fulfilment.await-delivery', undefined],
      ['v-1/cod:payment.record-collection', ['delivered']],
      ['v-1/cod:order.close-fulfilled', ['delivered']],
      ['v-1/cod:fulfilment.await-return', ['refused', 'unanswered']],
      ['v-1/cod:o-1:stock.restore', ['refused', 'unanswered']],
      ['v-1/cod:order.close-cancelled', ['refused', 'unanswered']],
    ]);
    for (const step of slipSteps(slip).filter(each => each.guard))
      expect(step.guard?.wait).toBe('v-1/cod:fulfilment.await-delivery');
  });

  it('waits on the shipment, and answers an unanswered delivery as a refusal and a lost return by stranding', () => {
    const steps = slipSteps(deliverySlip(delivery('card')));
    const awaitDelivery = steps.find(step =>
      step.step.endsWith('await-delivery'),
    );
    const awaitReturn = steps.find(step => step.step.endsWith('await-return'));

    expect(awaitDelivery?.parameters).toMatchObject({
      correlation: deliveryCorrelation('ord-1'),
      timeoutMs: 1_209_600_000,
      onTimeout: { outcome: 'unanswered' },
    });
    expect(awaitReturn?.parameters).toMatchObject({
      correlation: deliveryCorrelation('ord-1'),
      timeoutMs: 2_592_000_000,
      onTimeout: 'strand',
    });
  });

  it('collects no cash for a card order, and refunds it once the parcel is back', () => {
    const steps = slipSteps(deliverySlip(delivery('card')));

    expect(steps.map(step => step.step)).not.toContain(
      'v-1/card:payment.record-collection',
    );
    expect(steps.at(-1)).toMatchObject({
      step: 'v-1/card:payment.refund-after-delivery',
      parameters: { orderId: 'ord-1' },
    });
    expect(
      steps.find(step => step.step.endsWith('stock.restore'))?.parameters,
    ).toMatchObject({
      cause: 'return',
      organizationId: 'v-1',
      orderId: 'ord-1',
    });
  });

  it('records the cash a courier collected, for the order’s own group and vendor', () => {
    const collection = slipSteps(deliverySlip(delivery('cod'))).find(step =>
      step.step.endsWith('record-collection'),
    );

    expect(collection?.parameters).toEqual({
      groupId: 'grp-1',
      orderId: 'ord-1',
      vendorId: 'v-1',
      amount: 1000,
      taxableBase: 893,
      taxAmount: 107,
      taxRegime: 'general',
      currency: 'GTQ',
    });
  });

  it('reaches the vendor, and the buyer when one is named', () => {
    expect(
      deliverySlip({ ...delivery('card'), buyerId: 'p-1' }).audience,
    ).toEqual([
      { kind: 'organization', id: 'v-1' },
      { kind: 'party', id: 'p-1' },
    ]);
  });

  it('refuses a wait planted before the dispatch', () => {
    const slip = deliverySlip(delivery('cod'));
    const [dispatch, wait, ...rest] = slip.stages;
    const planted: Slip = { ...slip, stages: [wait!, dispatch!, ...rest] };

    expect(
      validateSlip(planted, flowCatalog).map(violation => violation.tag),
    ).toContain('WaitBeforeCommit');
  });

  it('refuses a step guarded on an outcome no wait is answered with', () => {
    const slip = deliverySlip(delivery('cod'));
    const planted: Slip = {
      ...slip,
      stages: slip.stages.map(stage => ({
        ...stage,
        steps: stage.steps.map(step =>
          step.guard === undefined
            ? step
            : { ...step, guard: { ...step.guard, outcomes: ['lost'] } },
        ),
      })),
    };

    expect(
      validateSlip(planted, flowCatalog).map(violation => violation.tag),
    ).toContain('UnknownGuard');
  });

  it('holds a delivery whose entitlements nobody stated to none', () => {
    const { entitlements: _none, ...unstated } = delivery('card');
    const outcomes = enumerateCompositions(deliveryRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [{ label: 'unstated', value: unstated }],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['unmet']);
  });
});

const aReturn = (
  paymentMethod: ReturnStart['paymentMethod'],
  customerId?: string,
  mode: ReturnStart['mode'] = 'counter',
): ReturnStart => ({
  mode,
  awaitPickupMs: 1_209_600_000,
  returnId: 'ret-1',
  orderId: 'ord-1',
  orderNumber: 'ABCD-EFGH',
  vendorId: 'v-1',
  paymentMethod,
  amount: 1050,
  currency: 'GTQ',
  reason: 'Roto',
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
      amount: 1050,
      taxableBase: 937,
      taxAmount: 113,
    },
  ],
  ...(customerId === undefined ? {} : { customerId }),
  entitlements: PROVISIONED,
});

describe('the return recipe', () => {
  it('composes a return of every tender', () => {
    const outcomes = enumerateCompositions(returnRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        { label: 'card', value: aReturn('card') },
        { label: 'cash', value: aReturn('cash') },
        { label: 'cod', value: aReturn('cod') },
        { label: 'link', value: aReturn('link') },
        { label: 'on account', value: aReturn('account', 'k-1') },
        { label: 'collected', value: aReturn('card', undefined, 'pickup') },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(
      Array(6).fill('composed'),
    );
  });

  it('holds a return whose entitlements nobody stated to none', () => {
    const { entitlements: _none, ...unstated } = aReturn('card');
    const outcomes = enumerateCompositions(returnRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [{ label: 'unstated', value: unstated }],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual(['unmet']);
  });

  it('claims, refunds its share, puts the goods back and settles', () => {
    const slip = Effect.runSync(
      compose(returnRecipe, flowCatalog, coordinator, aReturn('card'), OPTIONS),
    );

    expect(refsOf(slip)).toEqual([
      'v-1/card:order.claim-return',
      'v-1/card:payment.refund',
      'v-1/card:o-1:stock.restore',
      'v-1/card:order.settle-return',
    ]);
    expect(slipSteps(slip)[1]?.parameters).toEqual({
      orderId: 'ord-1',
      amount: 1050,
      cause: 'return',
      returnId: 'ret-1',
    });
    expect(slipSteps(slip)[2]?.parameters).toEqual({
      offeringId: 'o-1',
      unit: 'UN',
      quantity: 1,
      organizationId: 'v-1',
      orderId: 'ord-1',
      cause: 'return',
    });
  });

  it('waits for a collected return to be received before giving anything back', () => {
    const slip = Effect.runSync(
      compose(
        returnRecipe,
        flowCatalog,
        coordinator,
        aReturn('card', undefined, 'pickup'),
        OPTIONS,
      ),
    );

    expect(refsOf(slip)).toEqual([
      'v-1/card:order.claim-return',
      'v-1/card:fulfilment.open-pickup',
      'v-1/card:fulfilment.await-pickup',
      'v-1/card:payment.refund-after-delivery',
      'v-1/card:o-1:stock.restore-collected',
      'v-1/card:order.settle-return-collected',
      'v-1/card:fulfilment.withdraw',
      'v-1/card:order.release-return',
    ]);
    // The courier is the pivot; the refund rolls forward from it.
    expect(slipSteps(slip)[3]?.parameters).toEqual({
      orderId: 'ord-1',
      amount: 1050,
      cause: 'return',
      returnId: 'ret-1',
    });
    expect(slipSteps(slip)[1]?.parameters).toEqual({
      organizationId: 'v-1',
      shippingOrderId: 'return-ret-1',
      orderId: 'ord-1',
      returnId: 'ret-1',
      lines: [{ offeringId: 'o-1', name: 'Lámpara', unit: 'UN', quantity: 1 }],
    });
    expect(slipSteps(slip)[2]?.parameters).toEqual({
      organizationId: 'v-1',
      shippingOrderId: 'return-ret-1',
      correlation: 'delivery:return-ret-1',
      timeoutMs: 1_209_600_000,
      onTimeout: { outcome: 'unanswered' },
    });
    expect(slipSteps(slip)[6]?.parameters).toEqual({
      organizationId: 'v-1',
      shippingOrderId: 'return-ret-1',
    });
  });

  it('credits a sale on account back to its customer', () => {
    const slip = Effect.runSync(
      compose(
        returnRecipe,
        flowCatalog,
        coordinator,
        aReturn('account', 'k-1'),
        OPTIONS,
      ),
    );

    expect(refsOf(slip)).toContain('v-1/account:sales.credit-account');
    expect(
      slipSteps(slip).find(step => step.step.endsWith('sales.credit-account'))
        ?.parameters,
    ).toEqual({
      organizationId: 'v-1',
      customerId: 'k-1',
      orderId: 'ord-1',
      orderNumber: 'ABCD-EFGH',
      returnId: 'ret-1',
      amount: 1050,
      currency: 'GTQ',
    });
  });
});

const anAdjustment = (): AdjustmentStart => ({
  orderId: 'ord-1',
  adjustmentId: 'adj-1',
  vendorId: 'v-1',
  groupId: 'g-1',
  currency: 'GTQ',
  taxRegime: 'general',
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
    { itemIndex: 1, quantity: 1, lineTotal: 5000, taxTreatment: 'taxed' },
  ],
  entitlements: PROVISIONED,
  capabilityDigest: 'cap',
  buyerId: 'buyer-1',
  document: {
    lines: [
      {
        itemIndex: 0,
        quantity: 2370,
        lineTotal: 9480,
        taxableBase: 8464,
        taxAmount: 1016,
        taxRate: 1200,
      },
      {
        itemIndex: 1,
        quantity: 1,
        lineTotal: 5000,
        taxableBase: 4464,
        taxAmount: 536,
        taxRate: 1200,
      },
    ],
    netAmount: 12928,
    taxAmount: 1552,
    totalAmount: 14480,
  },
});

describe('the adjustment recipe (ADR 0092)', () => {
  it('claims, resizes each measured hold, then rewrites the order as its commit point', () => {
    const slip = Effect.runSync(
      compose(
        adjustmentRecipe,
        flowCatalog,
        coordinator,
        anAdjustment(),
        OPTIONS,
      ),
    );
    const step = (name: string) =>
      slipSteps(slip).find(each => each.step === name);

    expect(refsOf(slip)).toEqual([
      'v-1:order.claim-adjustment',
      'v-1:line-0:stock.resize',
      'v-1:order.apply-adjustment',
    ]);
    expect(step('v-1:line-0:stock.resize')?.parameters).toEqual({
      reference: 'g-1:cable',
      from: 2500,
      to: 2370,
      organizationId: 'v-1',
    });
    expect(step('v-1:order.apply-adjustment')?.parameters).toMatchObject({
      orderId: 'ord-1',
      adjustmentId: 'adj-1',
      linesRevision: 0,
      totalAmount: 14480,
    });
    expect(slip.audience).toEqual([
      { kind: 'flow', id: 'f', digest: 'cap' },
      { kind: 'organization', id: 'v-1' },
      { kind: 'party', id: 'buyer-1' },
    ]);
  });

  it('holds an adjustment whose entitlements nobody stated to none', () => {
    const { entitlements: _none, ...unstated } = anAdjustment();
    const outcomes = enumerateCompositions(adjustmentRecipe, flowCatalog, {
      contexts: [{ label: 'the coordinator', value: coordinator }],
      inputs: [
        { label: 'stated', value: anAdjustment() },
        { label: 'unstated', value: unstated },
      ],
    });

    expect(outcomes.map(outcome => outcome.outcome)).toEqual([
      'composed',
      'unmet',
    ]);
  });
});

describe('a confirmed link order’s answer (ADR 0092 §5)', () => {
  it('states the order’s document and the lines its parcel carries', () => {
    expect(
      confirmedAnswerOf({
        totalAmount: 14480,
        netAmount: 12928,
        taxAmount: 1552,
        items: [
          { offeringId: 'cable', name: 'Cable', saleUnit: 'M', quantity: 2370 },
          {
            offeringId: 'box',
            name: 'Caja',
            saleUnit: 'UN',
            quantity: 1,
            stockOfferingId: 'base',
            stockUnit: 'UN',
            stockQuantity: 12,
          },
        ],
      }),
    ).toEqual({
      amount: 14480,
      taxableBase: 12928,
      taxAmount: 1552,
      lines: [
        { offeringId: 'cable', name: 'Cable', unit: 'M', quantity: 2370 },
        {
          offeringId: 'box',
          name: 'Caja',
          unit: 'UN',
          quantity: 1,
          stockOfferingId: 'base',
          stockUnit: 'UN',
          stockQuantity: 12,
        },
      ],
    });
  });
});

describe('the flow catalog', () => {
  it('names every recipe it holds', () => {
    expect(Object.keys(FLOW_RECIPES)).toEqual([
      'checkout',
      'cancellation',
      'delivery',
      'return',
      'adjustment',
    ]);
  });

  // A contract change without a version bump changes a fingerprint here, and
  // the register reads this same file to check every call it names.
  it('matches its committed snapshot', async () => {
    await expect(
      `${JSON.stringify(catalogDocument(flowCatalog), null, 2)}\n`,
    ).toMatchFileSnapshot('../catalog-snapshot.json');
  });
});
