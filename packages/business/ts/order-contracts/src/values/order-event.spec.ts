import { Invalid } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  orderAudience,
  readCancelledOrder,
  readOrderOfferings,
  readPlacedOrder,
  readReturnedOrder,
} from './order-event.js';

const line = {
  amount: 10,
  pricePer: 1,
  saleUnit: 'UN',
  quantity: 2,
  lineTotal: 20,
  currency: 'GTQ',
};
/** A placed line as a reader pricing an order sees it: what it cost. */
const placedLine = { vendorId: 'v-1', lineTotal: 20, currency: 'GTQ' };

const fullLine = {
  ...line,
  offeringId: 'off-1',
  name: 'Cog',
  specificationId: 'spec-1',
  specificationVersion: 2,
  kind: 'good',
  taxTreatment: 'taxed',
  taxRate: 0.12,
  taxableBase: 18,
  taxAmount: 2,
};

const order = {
  id: 'o-1',
  vendorId: 'v-1',
  groupId: 'g-1',
  paymentMethod: 'card',
  status: 'paid',
  items: [fullLine],
  sellerTax: {
    taxId: '1234567-8',
    legalName: 'Ferretería Demo',
    taxRegime: 'general',
    establishmentCode: '1',
  },
  netAmount: 18,
  taxAmount: 2,
  totalAmount: 20,
  currency: 'GTQ',
};

const refused = (data: unknown) =>
  Effect.runPromise(Effect.flip(readPlacedOrder(data)));

describe('readPlacedOrder', () => {
  it('reads the vendor order, its group and tender, its lines and the channel type', async () => {
    const placed = await Effect.runPromise(
      readPlacedOrder({ ...order, channel: { type: 'counter' } }),
    );

    expect(placed).toEqual({
      orderId: 'o-1',
      vendorId: 'v-1',
      groupId: 'g-1',
      paymentMethod: 'card',
      // Each line carries the order's vendor for a reader pricing per line.
      lines: [placedLine],
      channelType: 'counter',
    });
  });

  it('reads an order with no channel — the storefront’s — as having none', async () => {
    const cancelled = await Effect.runPromise(
      readCancelledOrder({ ...order, id: 'o-2', channel: null }),
    );

    expect(cancelled).toEqual({
      orderId: 'o-2',
      vendorId: 'v-1',
      groupId: 'g-1',
      paymentMethod: 'card',
      lines: [placedLine],
    });
  });

  it('refuses a payload a fold could only get wrong', async () => {
    const payloads: unknown[] = [
      'not an object',
      { ...order, id: undefined },
      { ...order, vendorId: '' },
      { ...order, groupId: undefined },
      { ...order, paymentMethod: '' },
      { ...order, items: [] },
      { ...order, channel: { name: 'no type' } },
      { ...order, items: [null] },
      { ...order, items: [{ ...fullLine, amount: Number.NaN }] },
      { ...order, items: [{ ...fullLine, quantity: 'two' }] },
      // A quantity in the unit's scale is an integer, and a line names its
      // unit and price basis (ADR 0082).
      { ...order, items: [{ ...fullLine, quantity: 2.5 }] },
      { ...order, items: [{ ...fullLine, saleUnit: 'BOX' }] },
      { ...order, items: [{ ...fullLine, pricePer: 12 }] },
      { ...order, items: [{ ...fullLine, lineTotal: undefined }] },
      { ...order, items: [{ ...fullLine, currency: '' }] },
      // The whole fact (ADR 0078 §2): a fiscal member missing is a wrong ledger
      // entry, not a smaller one.
      { ...order, items: [line] },
      { ...order, items: [{ ...fullLine, taxAmount: undefined }] },
      { ...order, items: [{ ...fullLine, offeringId: '' }] },
      { ...order, sellerTax: undefined },
      { ...order, sellerTax: { ...order.sellerTax, taxRegime: '' } },
      { ...order, netAmount: undefined },
      { ...order, taxAmount: Number.NaN },
      { ...order, totalAmount: '20' },
      { ...order, status: '' },
      { ...order, currency: undefined },
    ];

    for (const payload of payloads) {
      expect(await refused(payload)).toBeInstanceOf(Invalid);
    }
  });
});

describe('readReturnedOrder', () => {
  const returned = {
    ...order,
    status: 'partially-returned',
    return: {
      id: 'ret-1',
      amount: 10,
      taxableBase: 9,
      taxAmount: 1,
      currency: 'GTQ',
      lines: [
        {
          offeringId: 'off-1',
          quantity: 1,
          amount: 10,
          taxableBase: 9,
          taxAmount: 1,
        },
      ],
    },
  };

  it('reads the return and the order it came back from', async () => {
    expect(await Effect.runPromise(readReturnedOrder(returned))).toEqual({
      orderId: 'o-1',
      vendorId: 'v-1',
      returnId: 'ret-1',
      amount: 10,
      totalAmount: 20,
      currency: 'GTQ',
    });
  });

  it('refuses an order with no return, or a return of nothing', async () => {
    for (const payload of [
      order,
      { ...returned, return: { ...returned.return, amount: 0 } },
      { ...returned, return: { ...returned.return, lines: [] } },
      { ...returned, return: { ...returned.return, id: '' } },
    ]) {
      expect(
        await Effect.runPromise(Effect.flip(readReturnedOrder(payload))),
      ).toBeInstanceOf(Invalid);
    }
  });
});

describe('orderAudience', () => {
  it('addresses the buyer and the order’s one vendor', () => {
    expect(orderAudience({ buyerId: 'p-1', vendorId: 'v-1' })).toEqual([
      { kind: 'party', id: 'p-1' },
      { kind: 'organization', id: 'v-1' },
    ]);
  });

  it('addresses only the vendor of an anonymous buyer, and nobody for neither', () => {
    expect(orderAudience({ vendorId: 'v-1' })).toEqual([
      { kind: 'organization', id: 'v-1' },
    ]);
    expect(orderAudience({ vendorId: '' })).toEqual([]);
    expect(orderAudience({})).toEqual([]);
  });

  it('addresses the anonymous buyer’s receipt by the digest its group keeps', () => {
    expect(
      orderAudience({ vendorId: 'v-1', groupId: 'g-1' }, 'digest-1'),
    ).toEqual([
      { kind: 'organization', id: 'v-1' },
      { kind: 'flow', id: 'g-1', digest: 'digest-1' },
    ]);
  });

  it('adds no receipt entry without a digest or a group', () => {
    expect(orderAudience({ vendorId: 'v-1', groupId: 'g-1' }, '')).toEqual([
      { kind: 'organization', id: 'v-1' },
    ]);
    expect(orderAudience({ vendorId: 'v-1', groupId: '' }, 'd')).toEqual([
      { kind: 'organization', id: 'v-1' },
    ]);
    expect(orderAudience({ vendorId: 'v-1' }, 'd')).toEqual([
      { kind: 'organization', id: 'v-1' },
    ]);
  });
});

describe('readOrderOfferings', () => {
  it('reads the vendor and each offering once, in line order', async () => {
    const read = await Effect.runPromise(
      readOrderOfferings({
        ...order,
        items: [
          { ...fullLine, offeringId: 'case' },
          { ...fullLine, offeringId: 'film' },
          { ...fullLine, offeringId: 'case' },
        ],
      }),
    );

    expect(read).toEqual({
      orderId: 'o-1',
      vendorId: 'v-1',
      offeringIds: ['case', 'film'],
    });
  });

  it('refuses a payload that is no order', async () => {
    const failure = await Effect.runPromise(
      Effect.flip(readOrderOfferings({ id: 'o-1' })),
    );

    expect(failure).toBeInstanceOf(Invalid);
  });
});
