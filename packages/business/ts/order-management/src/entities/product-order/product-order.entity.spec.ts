import {
  describeEntityColumns,
  deserializeSingleEntity,
  serializeEntity,
} from '@entifix/core';
import {
  SoldCharacteristicRow,
  SoldVariantRow,
} from '@r10c/business-ts-sales-vocabulary';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { OrderItem } from '../../values/order-item.js';
import { ProductOrder } from './product-order.entity.js';

const PLACED = new Date('2026-08-12T09:00:00.000Z');
const PAID = new Date('2026-08-12T09:05:00.000Z');

const lineData = (amount: number) => ({
  offeringId: 'off-1',
  name: 'Lámpara Aurora',
  specificationId: '',
  specificationVersion: 0,
  saleUnit: 'UN',
  quantity: 1,
  amount,
  pricePer: 1,
  lineTotal: amount,
  currency: 'EUR',
  reservationId: 'res-1',
  kind: 'good',
  taxTreatment: 'taxed',
  taxRate: 0,
  taxableBase: 0,
  taxAmount: 0,
});

const anOrder = () =>
  Object.assign(new ProductOrder('buyer-1'), {
    id: 'order-1',
    vendorId: 'vendor-a',
    groupId: 'group-1',
    paymentMethod: 'cod',
    channel: { id: 'ch-1', type: 'counter' },
    items: [
      Object.assign(
        new OrderItem('off-1', 'Lámpara Aurora', 1, 1000, 'EUR', 'res-1'),
        { saleUnit: 'UN' as const, pricePer: 1 as const, lineTotal: 1000 },
      ),
    ],
    placedAt: PLACED,
    paidAt: PAID,
  });

describe('ProductOrder', () => {
  it('serializes one vendor’s order: its vendor, its group, its tender and its lines', () => {
    expect(serializeEntity(ProductOrder, anOrder())).toEqual({
      id: 'order-1',
      number: '',
      buyerId: 'buyer-1',
      vendorId: 'vendor-a',
      groupId: 'group-1',
      paymentMethod: 'cod',
      channel: { id: 'ch-1', type: 'counter' },
      status: 'pending',
      // Nothing came back yet (ADR 0089 §2).
      items: [{ ...lineData(1000), returnedQuantity: 0, returningQuantity: 0 }],
      paymentEvidence: [],
      linesRevision: 0,
      adjustmentLines: [],
      placedAt: PLACED,
      paidAt: PAID,
      // Undocumented until a checkout states them (ADR 0078 §6).
      sellerTaxId: '',
      sellerLegalName: '',
      sellerTaxRegime: 'general',
      sellerEstablishmentCode: '',
      buyerTaxIdType: 'cf',
      buyerTaxId: '',
      buyerTaxName: '',
      netAmount: 0,
      taxAmount: 0,
      totalAmount: 0,
      currency: '',
      returnedAmount: 0,
      returnRevision: 0,
    });
  });

  it('rebuilds itself from a stored record', async () => {
    const order = (await Effect.runPromise(
      deserializeSingleEntity(ProductOrder, {
        ...serializeEntity(ProductOrder, anOrder()),
        id: 'order-1',
        status: 'dispatched',
      }),
    )) as ProductOrder;

    expect(order).toMatchObject({
      id: 'order-1',
      buyerId: 'buyer-1',
      vendorId: 'vendor-a',
      groupId: 'group-1',
      paymentMethod: 'cod',
      status: 'dispatched',
      items: [lineData(1000)],
    });
    expect(order.channel).toEqual({ id: 'ch-1', type: 'counter' });
    expect(order.paidAt).toEqual(PAID);
  });

  it('keeps on a line the volume price it was charged, and none for the base price', async () => {
    const tiered = Object.assign(anOrder(), {
      items: [
        Object.assign(
          new OrderItem('off-1', 'Lámpara Aurora', 12, 900, 'EUR', 'res-1'),
          {
            saleUnit: 'UN' as const,
            pricePer: 1 as const,
            tierFrom: 10,
            lineTotal: 10_800,
          },
        ),
      ],
    });

    const stored = serializeEntity(ProductOrder, tiered);
    const read = (await Effect.runPromise(
      deserializeSingleEntity(ProductOrder, stored),
    )) as ProductOrder;

    expect(read.items[0]?.tierFrom).toBe(10);
    expect(anOrder().items[0]?.tierFrom).toBeUndefined();
  });

  it('keeps the vendor’s customer a counter sale was made to, and where each line’s price came from', async () => {
    const sold = Object.assign(anOrder(), {
      customerId: 'customer-1',
      customerName: 'Constructora Sol',
      items: [
        Object.assign(
          new OrderItem('off-1', 'Lámpara Aurora', 1, 520, 'GTQ', 'res-1'),
          {
            saleUnit: 'UN' as const,
            pricePer: 1 as const,
            priceSource: 'customer' as const,
            lineTotal: 520,
          },
        ),
      ],
    });

    const read = (await Effect.runPromise(
      deserializeSingleEntity(
        ProductOrder,
        serializeEntity(ProductOrder, sold),
      ),
    )) as ProductOrder;

    expect([read.customerId, read.customerName]).toEqual([
      'customer-1',
      'Constructora Sol',
    ]);
    expect(read.items[0]?.priceSource).toBe('customer');
    expect(anOrder().customerId).toBeUndefined();
  });

  it('keeps on a line the characteristics and the variant it was sold as', async () => {
    const sold = Object.assign(anOrder(), {
      items: [
        Object.assign(
          new OrderItem('off-1', 'Tornillo', 1, 100, 'GTQ', 'res-1'),
          {
            saleUnit: 'UN' as const,
            pricePer: 1 as const,
            lineTotal: 100,
            characteristics: [
              Object.assign(
                new SoldCharacteristicRow('Largo', '50', 'number'),
                {
                  unit: 'mm',
                },
              ),
            ],
            variantValues: [new SoldVariantRow('color', 'Negro')],
          },
        ),
      ],
    });

    const read = (await Effect.runPromise(
      deserializeSingleEntity(
        ProductOrder,
        serializeEntity(ProductOrder, sold),
      ),
    )) as ProductOrder;

    const [line] = read.items;
    expect(
      line?.characteristics?.map(({ label, value, valueType, unit }) => [
        label,
        value,
        valueType,
        unit,
      ]),
    ).toEqual([['Largo', '50', 'number', 'mm']]);
    expect(
      line?.variantValues?.map(({ axis, value }) => [axis, value]),
    ).toEqual([['color', 'Negro']]);
  });

  it('keeps on each line the description and the version it was sold as', () => {
    const line = new OrderItem('off-1', 'Lámpara Aurora', 1, 1000, 'EUR');
    line.description = 'De bronce.';
    line.specificationId = 'spec-1';
    line.specificationVersion = 2;

    expect(line).toMatchObject({
      description: 'De bronce.',
      specificationId: 'spec-1',
      specificationVersion: 2,
    });
  });

  it('opens pending, paid by card, owing nobody, with no buyer for a counter sale', () => {
    const order = new ProductOrder();

    expect(order).toMatchObject({
      vendorId: '',
      groupId: '',
      paymentMethod: 'card',
      status: 'pending',
      items: [],
    });
    expect(order.buyerId).toBeUndefined();
  });

  it('lets a vendor’s list filter and sort on its own vendor, and keeps the lines and channel out of the allowlist', () => {
    const columns = describeEntityColumns(ProductOrder);
    const named = (name: string) =>
      columns.find(column => column.name === name);

    expect(named('vendorId')).toMatchObject({
      filterable: true,
      sortable: true,
    });
    expect(named('groupId')?.filterable).toBe(true);
    expect(named('items')).toMatchObject({
      filterable: false,
      sortable: false,
    });
    expect(named('channel')).toMatchObject({
      filterable: false,
      sortable: false,
    });
  });

  it('accepts the setters a repository writes back through', () => {
    const order = new ProductOrder();
    order.buyerId = 'buyer-9';

    expect(order.buyerId).toBe('buyer-9');
  });

  it('reads its amounts as money in minor units of its own currency', () => {
    // Every amount in the fleet is stored in minor units. Without `money`, a
    // generated table prints 5499 where a person reads Q54.99.
    const columns = describeEntityColumns(OrderItem);
    for (const name of ['amount']) {
      expect(columns.find(column => column.name === name)?.money).toEqual({
        unit: 'minor',
        currencyMember: 'currency',
      });
    }
  });
});
