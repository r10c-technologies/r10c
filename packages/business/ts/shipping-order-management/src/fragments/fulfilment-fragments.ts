import { defineFragment } from '@entifix/business/flow';
import { openStruct } from '@entifix/core';
import { participantRefusal } from '@r10c/business-ts-flow-contracts';
import { DeliveryDestinationSchema } from '@r10c/business-ts-order-contracts';
import { SaleUnits } from '@r10c/business-ts-sales-vocabulary';
import { Schema } from 'effect';

import { SHIPPING_ORDER_NOT_TRANSITIONABLE } from '../failures/shipping-failures';

/** The participant every fulfilment fragment calls. */
const PARTICIPANT = 'fulfilment-service';

/**
 * A shipment's id, provided by its opening. It is the vendor order's own id —
 * one shipment per order — so a flow on an order that already exists names its
 * shipment without having opened it.
 */
const ShippingOrderId = Schema.String;

const SHIPMENT = openStruct({ id: ShippingOrderId, status: Schema.String });

/**
 * The guide a dispatched parcel carries: its courier as named at the guide,
 * its number and where it is followed — empty when the courier has no page.
 */
export const GUIDE = {
  courierName: Schema.String,
  trackingNumber: Schema.String,
  trackingUrl: Schema.String,
};

const REQUIRES = { entitlements: ['shipping-order-management'] } as const;

/** The refusal every move on an open shipment can answer. */
const MOVE_REFUSAL = participantRefusal([
  'notFound',
  SHIPPING_ORDER_NOT_TRANSITIONABLE,
]);

/** What opening a shipment takes, whoever states the lines. */
const OPEN_CONTRACT = {
  input: openStruct({
    orderId: Schema.NonEmptyString,
    orderNumber: Schema.NonEmptyString,
    groupId: Schema.NonEmptyString,
    // Who receives the parcel and where: the buyer's contact less the email
    // (ADR 0076 §1). Checked again where the shipment is written.
    destination: openStruct({
      name: Schema.String,
      phone: Schema.String,
      destination: DeliveryDestinationSchema,
    }),
    paymentMethod: Schema.NonEmptyString,
    amountDue: Schema.Number,
    // The order's tax as the checkout stated it, for a collection to record
    // (ADR 0078 §6).
    taxableBase: Schema.Number,
    taxAmount: Schema.Number,
    taxRegime: Schema.String,
    currency: Schema.NonEmptyString,
    // What goes in the parcel, under the name it was sold as (#582).
    lines: Schema.Array(
      openStruct({
        offeringId: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        unit: Schema.Literals(SaleUnits),
        quantity: Schema.Int,
      }),
    ),
  }),
  output: SHIPMENT,
  failure: participantRefusal(['invalidBody', 'invalid']),
};

/**
 * Open the vendor's shipment for one vendor order. After the checkout's commit
 * point, so retried rather than compensated; an open repeated on its command
 * answers the first shipment.
 */
export const fulfilmentOpen = defineFragment({
  id: 'fulfilment.open',
  version: 6,
  module: 'shipping-order-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/shipping-order' },
  cardinality: 'perVendor',
  isolation: 'none',
  requires: REQUIRES,
  consumes: {
    orderId: Schema.String,
    orderNumber: Schema.String,
    groupId: Schema.String,
  },
  provides: { shippingOrderId: ShippingOrderId },
  contract: OPEN_CONTRACT,
});

/**
 * Open the shipment of an order paid by link, once its seller confirmed the
 * payment: the same route as {@link fulfilmentOpen}, but what goes in the
 * parcel and its tax are the wait's — the order as confirmed — never the
 * checkout's start, which a seller's adjustment may have outdated
 * (ADR 0092 §5).
 */
export const fulfilmentOpenConfirmed = defineFragment({
  id: 'fulfilment.open-confirmed',
  version: 1,
  module: 'shipping-order-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/shipping-order' },
  cardinality: 'perVendor',
  isolation: 'none',
  requires: REQUIRES,
  consumes: {
    orderId: Schema.String,
    orderNumber: Schema.String,
    groupId: Schema.String,
    lines: Schema.Array(Schema.Unknown),
    taxableBase: Schema.Number,
    taxAmount: Schema.Number,
  },
  provides: { shippingOrderId: ShippingOrderId },
  contract: OPEN_CONTRACT,
});

/**
 * Hold a shipment before dispatch — a cancellation's semantic lock. Exactly one
 * of a hold and a dispatch racing on one shipment wins, because both are one
 * conditional write on its status (ADR 0070). Compensated by releasing it.
 */
export const fulfilmentHold = defineFragment({
  id: 'fulfilment.hold',
  version: 2,
  module: 'shipping-order-management',
  kind: 'compensatable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/shipping-order/:shippingOrderId/hold' },
  compensation: {
    method: 'DELETE',
    path: '/api/shipping-order/:shippingOrderId/hold',
  },
  cardinality: 'one',
  isolation: 'semanticLock',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: MOVE_REFUSAL,
  },
});

/** Let a held shipment go back to awaiting dispatch; undone by holding again. */
export const fulfilmentRelease = defineFragment({
  id: 'fulfilment.release',
  version: 2,
  module: 'shipping-order-management',
  kind: 'compensatable',
  participant: PARTICIPANT,
  call: { method: 'DELETE', path: '/api/shipping-order/:shippingOrderId/hold' },
  compensation: {
    method: 'POST',
    path: '/api/shipping-order/:shippingOrderId/hold',
  },
  cardinality: 'one',
  isolation: 'semanticLock',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: MOVE_REFUSAL,
  },
});

/** Withdraw a shipment that will never ship. After a cancellation's pivot. */
export const fulfilmentWithdraw = defineFragment({
  id: 'fulfilment.withdraw',
  version: 2,
  module: 'shipping-order-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: {
    method: 'POST',
    path: '/api/shipping-order/:shippingOrderId/withdrawal',
  },
  cardinality: 'one',
  isolation: 'reRead',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: MOVE_REFUSAL,
  },
});

/**
 * Hand the parcel to a courier: the delivery flow's pivot, and irreversible —
 * goods that left come back only as a return. It takes the same semantic lock
 * a hold does, so a dispatch never lands on a cancellation in flight.
 */
export const fulfilmentDispatch = defineFragment({
  id: 'fulfilment.dispatch',
  version: 3,
  module: 'shipping-order-management',
  kind: 'pivot',
  participant: PARTICIPANT,
  call: {
    method: 'POST',
    path: '/api/shipping-order/:shippingOrderId/dispatch-step',
  },
  cardinality: 'one',
  irreversible: true,
  isolation: 'semanticLock',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  // The guide the parcel left with, read off the shipment the pivot moved: the
  // buyer reads order-service and never a vendor's store, so the order is
  // told (ADR 0081 §11).
  provides: GUIDE,
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: openStruct({
      id: ShippingOrderId,
      status: Schema.String,
      ...GUIDE,
    }),
    failure: MOVE_REFUSAL,
  },
});

/**
 * Wait for the courier's report: answered `delivered` or `refused` by the
 * `shipping-order.*` event the vendor's record makes, and by the delivery
 * window's timeout when nothing came. A wait makes no call; the one named is
 * the read that says where the shipment stands.
 */
export const fulfilmentAwaitDelivery = defineFragment({
  id: 'fulfilment.await-delivery',
  version: 3,
  outcomes: ['delivered', 'refused'],
  module: 'shipping-order-management',
  kind: 'wait',
  participant: PARTICIPANT,
  call: { method: 'GET', path: '/api/shipping-order/:shippingOrderId' },
  cardinality: 'one',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: participantRefusal([]),
  },
});

/**
 * Wait for a refused parcel to reach the vendor again: answered `returned` by
 * `shipping-order.returned`. A `delivered` or `refused` arriving now is a
 * report for the wait before, and is refused rather than taken.
 */
export const fulfilmentAwaitReturn = defineFragment({
  id: 'fulfilment.await-return',
  version: 3,
  outcomes: ['returned'],
  module: 'shipping-order-management',
  kind: 'wait',
  participant: PARTICIPANT,
  call: { method: 'GET', path: '/api/shipping-order/:shippingOrderId' },
  cardinality: 'one',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: participantRefusal([]),
  },
});

/**
 * Send a courier to collect a return from the buyer (ADR 0090 §4–§5): a
 * pickup return's pivot. Once a courier is on the way the return goes ahead,
 * so the refund and everything after it roll forward from here; a pickup that
 * never arrives is withdrawn and its claim released, never undone. Its id is
 * the return's, so a repeated open names the same pickup.
 */
export const fulfilmentOpenPickup = defineFragment({
  id: 'fulfilment.open-pickup',
  version: 1,
  module: 'shipping-order-management',
  kind: 'pivot',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/shipping-order/pickup' },
  cardinality: 'one',
  irreversible: true,
  isolation: 'none',
  requires: REQUIRES,
  provides: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({
      shippingOrderId: ShippingOrderId,
      orderId: Schema.NonEmptyString,
      returnId: Schema.NonEmptyString,
      lines: Schema.Array(
        openStruct({
          offeringId: Schema.NonEmptyString,
          name: Schema.String,
          unit: Schema.Literals(SaleUnits),
          quantity: Schema.Int,
        }),
      ),
    }),
    output: SHIPMENT,
    failure: participantRefusal([
      'notFound',
      'invalidBody',
      'pickupAddressGone',
    ]),
  },
});

/**
 * Wait for a return to reach the vendor: answered `received` by
 * `shipping-order.received`, and by the pickup window's timeout when nothing
 * came — on which the flow withdraws the pickup and releases its claim.
 */
export const fulfilmentAwaitPickup = defineFragment({
  id: 'fulfilment.await-pickup',
  version: 1,
  outcomes: ['received'],
  module: 'shipping-order-management',
  kind: 'wait',
  participant: PARTICIPANT,
  call: { method: 'GET', path: '/api/shipping-order/:shippingOrderId' },
  cardinality: 'one',
  requires: REQUIRES,
  consumes: { shippingOrderId: ShippingOrderId },
  contract: {
    input: openStruct({ shippingOrderId: ShippingOrderId }),
    output: SHIPMENT,
    failure: participantRefusal([]),
  },
});

/** Every fragment shipping-order-management contributes. */
export const FULFILMENT_FRAGMENTS = [
  fulfilmentOpen,
  fulfilmentHold,
  fulfilmentRelease,
  fulfilmentWithdraw,
  fulfilmentDispatch,
  fulfilmentAwaitDelivery,
  fulfilmentAwaitReturn,
  fulfilmentOpenPickup,
  fulfilmentAwaitPickup,
  fulfilmentOpenConfirmed,
] as const;
