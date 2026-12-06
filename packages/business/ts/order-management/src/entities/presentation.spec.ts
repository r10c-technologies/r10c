import { describeEntityColumns } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { OrderItem } from '../values/order-item.js';
import { PaymentEvidence } from '../values/payment-evidence.js';
import { ProductOrder } from './product-order/index.js';
import { ReturnRequest, ReturnRequestLine } from './return-request/index.js';

const presented = (target: Parameters<typeof describeEntityColumns>[0]) =>
  new Map(describeEntityColumns(target).map(member => [member.name, member]));

/**
 * What an order's detail draws (#783): a record a seller works from, not a
 * dump of every member it carries.
 */
describe('an order as a seller reads it', () => {
  it('draws no id a person has no use for', () => {
    const item = presented(OrderItem);
    for (const member of ['offeringId', 'specificationId', 'reservationId'])
      expect(item.get(member)?.presentation, member).toBe('none');
    const evidence = presented(PaymentEvidence);
    for (const member of ['id', 'objectKey', 'sha256'])
      expect(evidence.get(member)?.presentation, member).toBe('none');
    expect(presented(ProductOrder).get('buyerId')?.presentation).toBe('none');
    // A return request's line names its product, not its position (#rehearsal).
    expect(presented(ReturnRequestLine).get('itemIndex')?.presentation).toBe(
      'none',
    );
    expect(presented(ReturnRequestLine).get('name')?.presentation).not.toBe(
      'none',
    );
  });

  it('leaves what a later state fills out until it does', () => {
    const order = presented(ProductOrder);
    for (const member of ['paidAt', 'courierName', 'fiscalAuthorization'])
      expect(order.get(member)?.presentation, member).toBe('whenSet');
  });

  it("draws a return request's lines as their own rows", () => {
    expect(presented(ReturnRequest).get('lines')?.childType).toBe(
      ReturnRequestLine,
    );
  });

  it('reads a rate as a percentage and a file as its size', () => {
    expect(presented(OrderItem).get('taxRate')).toMatchObject({
      scaled: { scale: 2 },
      unit: 'percent',
    });
    expect(presented(PaymentEvidence).get('byteSize')?.unit).toBe('byte');
  });
});
