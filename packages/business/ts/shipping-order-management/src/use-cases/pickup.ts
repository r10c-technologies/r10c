import { NotFound } from '@entifix/core';
import { SaleUnits } from '@r10c/business-ts-sales-vocabulary';
import { Effect, Schema } from 'effect';

import { ShippingOrder } from '../entities/shipping-order';
import { PickupAddressGone } from '../failures/shipping-failures';
import { ShippingOrderStoreTag } from '../ports/shipping-order-store';
import { pickupIdOf } from '../values/shipping-direction';
import { ShippingLine } from '../values/shipping-line';

/** What a return's flow asks to be collected: whose order, which return, what. */
export const PickupRequest = Schema.Struct({
  orderId: Schema.NonEmptyString,
  returnId: Schema.NonEmptyString,
  lines: Schema.Array(
    Schema.Struct({
      offeringId: Schema.NonEmptyString,
      name: Schema.String,
      unit: Schema.Literals(SaleUnits),
      quantity: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ).check(Schema.isMinLength(1)),
});
export type PickupRequest = typeof PickupRequest.Type;

/**
 * Open a return shipment: a courier collecting what a buyer sends back
 * ([ADR 0090](../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) §4).
 * It goes to where the order's parcel went, copied from the delivery — the
 * buyer is never asked again — and its id is the return's, so a repeated open
 * names the same pickup.
 */
export const openPickup = (
  organizationId: string,
  request: PickupRequest,
  now: Date,
  commandId: string | undefined,
) =>
  Effect.gen(function* () {
    const store = yield* ShippingOrderStoreTag;
    // A delivery is its order's own id (one shipment per order).
    const delivery = yield* store.get(organizationId, request.orderId);
    if (delivery === undefined || delivery.direction !== 'outbound')
      return yield* new NotFound({ entity: 'shipping-order' });
    if (delivery.destination.length === 0)
      return yield* new PickupAddressGone({ orderId: request.orderId });

    const pickup = new ShippingOrder();
    pickup.id = pickupIdOf(request.returnId);
    pickup.direction = 'return';
    pickup.returnId = request.returnId;
    pickup.orderId = delivery.orderId;
    pickup.orderNumber = delivery.orderNumber;
    pickup.groupId = delivery.groupId;
    // A fresh read: its rows are this shipment's alone.
    pickup.destination = delivery.destination;
    pickup.paymentMethod = delivery.paymentMethod;
    // Nothing is collected at the door: the refund waits for the goods.
    pickup.amountDue = 0;
    pickup.currency = delivery.currency;
    pickup.taxRegime = delivery.taxRegime;
    pickup.lines = request.lines.map(line =>
      Object.assign(
        new ShippingLine(line.offeringId, line.name, line.quantity),
        {
          unit: line.unit,
        },
      ),
    );
    pickup.openedAt = now;
    return yield* store.open(organizationId, pickup, commandId);
  });
