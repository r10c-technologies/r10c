import { defineFragment } from '@entifix/business/flow';
import { openStruct } from '@entifix/core';
import { participantRefusal } from '@r10c/business-ts-flow-contracts';
import { RefundCauses } from '@r10c/business-ts-payment-contracts';
import { Schema } from 'effect';

/** The participant every payment fragment calls. */
const PARTICIPANT = 'payment-service';

const PAYMENT = openStruct({ id: Schema.String, status: Schema.String });

/** One card vendor's share of a capture, by the vendor it is owed to. */
const Share = openStruct({
  vendorId: Schema.NonEmptyString,
  amount: Schema.Number,
  // The order's taxable base and tax and the seller's regime, stated from the
  // document the coordinator computed; payment stores them as told and reads
  // no order (ADR 0078 §2).
  taxableBase: Schema.Number,
  taxAmount: Schema.Number,
  taxRegime: Schema.NonEmptyString,
});

/**
 * Take the money for the whole checkout group: checkout's pivot, irreversible
 * — a refund is a new record with its own money movement, never the capture's
 * absence (ADR 0054) — and split into one allocation per vendor order. A
 * cash-on-delivery segment takes no capture.
 *
 * It runs outside every vendor segment, so the order ids it consumes arrive
 * as one map, by vendor: each share is allocated to the order its vendor's
 * segment wrote.
 */
export const paymentCapture = defineFragment({
  id: 'payment.capture',
  version: 4,
  module: 'payment-management',
  kind: 'pivot',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/payment' },
  cardinality: 'one',
  irreversible: true,
  excludedFrom: { paymentMethod: ['cod'] },
  consumes: { groupId: Schema.String, orderId: Schema.String },
  contract: {
    input: openStruct({
      groupId: Schema.NonEmptyString,
      currency: Schema.NonEmptyString,
      shares: Schema.Array(Share),
      orderId: Schema.Record(Schema.String, Schema.String),
    }),
    output: PAYMENT,
    failure: participantRefusal(['invalidBody', 'paymentDeclined']),
  },
});

/**
 * Give money back for one vendor order — all of what is left of its share, or
 * the part asked for: the pivot of a cancellation and of a return (ADR 0089), irreversible for the reason a
 * capture is — un-refunding is charging a customer again (ADR 0058).
 */
export const paymentRefund = defineFragment({
  id: 'payment.refund',
  version: 3,
  module: 'payment-management',
  kind: 'pivot',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/refund' },
  cardinality: 'one',
  irreversible: true,
  contract: {
    input: openStruct({
      orderId: Schema.NonEmptyString,
      amount: Schema.optional(Schema.Number),
      // Why the money goes back, carried to settlement on `payment.refunded`:
      // a cancellation's join, or a return's own share (ADR 0089 §4).
      cause: Schema.Literals(RefundCauses),
      returnId: Schema.optional(Schema.NonEmptyString),
    }),
    output: PAYMENT,
    failure: participantRefusal([
      'invalidBody',
      'noCapturedPayment',
      'refundDeclined',
      'refundExceedsCapture',
    ]),
  },
});

/**
 * Record the cash a courier collected for one cash-on-delivery order, after
 * the delivery — so retried, and idempotent on its command.
 */
export const paymentRecordCollection = defineFragment({
  id: 'payment.record-collection',
  version: 2,
  module: 'payment-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/collection' },
  cardinality: 'one',
  isolation: 'commutative',
  contract: {
    input: openStruct({
      groupId: Schema.NonEmptyString,
      orderId: Schema.NonEmptyString,
      vendorId: Schema.NonEmptyString,
      amount: Schema.Number,
      // The order's tax, stated at checkout and carried on its shipment, so the
      // cash collected records it as a card capture does (ADR 0078 §6).
      taxableBase: Schema.Number,
      taxAmount: Schema.Number,
      taxRegime: Schema.String,
      currency: Schema.NonEmptyString,
    }),
    output: PAYMENT,
    failure: participantRefusal(['invalidBody']),
  },
});

/**
 * Record the payment link a seller confirmed, after the checkout's wait was
 * answered `confirmed`: a `link` payment for that one order, its provider
 * reference the seller's authorization number (ADR 0081 §2). The money moved
 * at the seller's acquirer past the slip's commit point, so this step rolls
 * forward like a cash-on-delivery collection — retried, idempotent on its key —
 * and calls the same route under the same crossing permission.
 *
 * Its amount, net and tax are the wait's — the order as confirmed — never the
 * start's: a seller's adjustment may have moved them since (ADR 0092 §5).
 */
export const paymentRecordConfirmation = defineFragment({
  id: 'payment.record-confirmation',
  version: 2,
  module: 'payment-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/collection' },
  cardinality: 'perVendor',
  isolation: 'commutative',
  consumes: {
    orderId: Schema.String,
    paymentReference: Schema.String,
    amount: Schema.Number,
    taxableBase: Schema.Number,
    taxAmount: Schema.Number,
  },
  contract: {
    input: openStruct({
      groupId: Schema.NonEmptyString,
      orderId: Schema.NonEmptyString,
      vendorId: Schema.NonEmptyString,
      amount: Schema.Number,
      taxableBase: Schema.Number,
      taxAmount: Schema.Number,
      taxRegime: Schema.String,
      currency: Schema.NonEmptyString,
      tender: Schema.Literal('link'),
      // The flow binds it from the wait; the route reads it by this name.
      paymentReference: Schema.NonEmptyString,
    }),
    output: PAYMENT,
    failure: participantRefusal(['invalidBody']),
  },
});

/**
 * Record a counter sale carried on the customer's account, once the charge
 * landed: an `account` payment for that one order, its provider reference the
 * charge's account movement (ADR 0088 §4). Past the commit point —
 * `flow.commit` — so retried rather than undone, idempotent on its key; it
 * calls the collection route under the same crossing permission, and its
 * `payment.captured` is what lets the order be paid, documented and settled
 * like any counter sale.
 */
export const paymentRecordAccount = defineFragment({
  id: 'payment.record-account',
  version: 1,
  module: 'payment-management',
  kind: 'retriable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/collection' },
  cardinality: 'perVendor',
  isolation: 'commutative',
  consumes: {
    orderId: Schema.String,
    paymentReference: Schema.String,
  },
  contract: {
    input: openStruct({
      groupId: Schema.NonEmptyString,
      orderId: Schema.NonEmptyString,
      vendorId: Schema.NonEmptyString,
      amount: Schema.Number,
      taxableBase: Schema.Number,
      taxAmount: Schema.Number,
      taxRegime: Schema.String,
      currency: Schema.NonEmptyString,
      tender: Schema.Literal('account'),
      // The charge's movement id, bound from `sales.charge-account`.
      paymentReference: Schema.NonEmptyString,
    }),
    output: PAYMENT,
    failure: participantRefusal(['invalidBody']),
  },
});

/**
 * May this seller's order be paid cash on delivery? A read before the commit
 * point with nothing to undo, so `readOnly`: over the limit, or a seller who
 * does not ship it, refuses the checkout before anything was held.
 */
export const paymentCodEligible = defineFragment({
  id: 'payment.cod-eligible',
  version: 1,
  module: 'payment-management',
  kind: 'compensatable',
  readOnly: true,
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/cod-eligibility' },
  cardinality: 'perVendor',
  isolation: 'reRead',
  contract: {
    input: openStruct({
      vendorId: Schema.NonEmptyString,
      amount: Schema.Number,
    }),
    output: openStruct({ vendorId: Schema.String }),
    failure: participantRefusal([
      'invalidBody',
      'codOverLimit',
      'codNotEntitled',
    ]),
  },
});

/**
 * Give money back for a card order whose parcel was refused or returned: the
 * same refund as {@link paymentRefund}, as a step **after** another flow's
 * pivot rather than as one. The delivery flow already passed its point of no
 * return when it dispatched the parcel, a slip has one, and past it every
 * step rolls forward — so a refund that has to happen is retried until it
 * does, idempotent on its key, the allocation's guarded `$inc` refusing
 * anything over what was captured (ADR 0054, ADR 0070).
 */
export const paymentRefundAfterDelivery = defineFragment({
  ...paymentRefund,
  id: 'payment.refund-after-delivery',
  version: 2,
  kind: 'retriable',
});

/** Every fragment payment-management contributes. */
export const PAYMENT_FRAGMENTS = [
  paymentCapture,
  paymentRefund,
  paymentRefundAfterDelivery,
  paymentRecordCollection,
  paymentRecordConfirmation,
  paymentRecordAccount,
  paymentCodEligible,
] as const;
