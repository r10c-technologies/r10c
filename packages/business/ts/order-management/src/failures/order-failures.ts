import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * The code a participant answers when an order is past cancelling — named
 * because the cancellation flow's fragment reads it off a refusal.
 */
export const ORDER_NOT_CANCELLABLE = 'orderNotCancellable';

/**
 * An order a flow refuses because of where it stands: no longer `paid` or
 * `confirmed`, or already claimed by another cancellation. "Never", not "not yet" — compare
 * {@link PaymentPending}.
 */
export class OrderNotCancellable extends Failure.conflict<OrderNotCancellable>()(
  'OrderNotCancellable',
  ORDER_NOT_CANCELLABLE,
  { orderId: Schema.String, reason: Schema.String },
  { message: ({ reason }) => reason },
) {}

/**
 * A move the order's status does not allow: confirming an order already
 * dispatched, closing one that never left. A conflict with the record as it
 * stands, never a malformed request.
 */
export class OrderNotTransitionable extends Failure.conflict<OrderNotTransitionable>()(
  'OrderNotTransitionable',
  'orderNotTransitionable',
  {
    orderId: Schema.String,
    standing: Schema.String,
    transition: Schema.String,
  },
  {
    message: ({ standing, transition }) =>
      `an order in '${standing}' cannot ${transition}`,
  },
) {}

/**
 * A buyer cancelling before `payment.captured` has turned the order `paid`.
 * Kept apart from {@link OrderNotCancellable} because the two ask for opposite
 * things: this one is "not yet", and telling a buyer it failed would tell them
 * to stop trying.
 */
export class PaymentPending extends Failure.conflict<PaymentPending>()(
  'PaymentPending',
  'paymentPending',
  { orderId: Schema.String },
  { message: () => 'the payment is still being confirmed' },
) {}

/**
 * Every way a buyer's capability can fail, answered alike and carrying
 * nothing: saying which part was wrong would teach a caller how to forge the
 * rest.
 */
export class CancelNotAuthorized extends Failure.unauthenticated<CancelNotAuthorized>()(
  'CancelNotAuthorized',
  'cancelNotAuthorized',
  {},
  { message: () => 'the order cannot be cancelled from here' },
) {}

/**
 * A buyer asking Mi cuenta to open a receipt whose window is over: past its
 * `receiptEndsAt`, or a sale that never had one to give. Said plainly, unlike
 * {@link CancelNotAuthorized}: the buyer's own session already proved the
 * order is theirs, so there is nothing to forge (ADR 0076 §6).
 */
export class ReceiptClosed extends Failure.conflict<ReceiptClosed>()(
  'ReceiptClosed',
  'receiptClosed',
  {},
  { message: () => 'this receipt can no longer be opened' },
) {}

/**
 * A payment-link move on an order no longer waiting for its payment: the
 * window lapsed and expired it, the buyer withdrew it, or it was confirmed
 * already. A confirmation that lost to an expiry is refused with this, and the
 * money the buyer paid goes back through the seller's acquirer — the platform
 * never held it (ADR 0081 §4).
 */
export class OrderNotAwaitingPayment extends Failure.conflict<OrderNotAwaitingPayment>()(
  'OrderNotAwaitingPayment',
  'orderNotAwaitingPayment',
  { orderId: Schema.String, standing: Schema.String },
  {
    message: ({ standing }) =>
      `an order in '${standing}' is not waiting for its payment`,
  },
) {}

/**
 * A payment link or confirmation the order cannot carry: a link that is not
 * `https`, too long, from a provider nobody configured or from a host its
 * provider does not serve links from; a confirmation with no authorization
 * number (ADR 0081 §10). `field` names which member, for the form to point at.
 */
export class InvalidPaymentDetails extends Failure.invalid<InvalidPaymentDetails>()(
  'InvalidPaymentDetails',
  'invalidPaymentDetails',
  { field: Schema.String, reason: Schema.String },
  { message: ({ reason }) => reason },
) {}

/**
 * A payment receipt whose bytes are not a JPEG, PNG, WebP or PDF — whatever
 * type it was declared as. SVG and HTML are refused because a browser can
 * execute them (ADR 0081 §7).
 */
export class EvidenceTypeRefused extends Failure.invalid<EvidenceTypeRefused>()(
  'EvidenceTypeRefused',
  'evidenceTypeRefused',
  {},
  { message: () => 'a receipt is a JPEG, PNG, WebP or PDF file' },
) {}

/** A payment receipt larger than `order / evidenceMaxBytes` (ADR 0081 §7). */
export class EvidenceTooLarge extends Failure.invalid<EvidenceTooLarge>()(
  'EvidenceTooLarge',
  'evidenceTooLarge',
  { maxBytes: Schema.Number },
  { message: ({ maxBytes }) => `a receipt is at most ${maxBytes} bytes` },
) {}

/**
 * An order that already holds `order / evidenceMaxCount` receipts: the count
 * and the size bound what one capability can do to its own order, in place of
 * a rate limit (ADR 0081 §7).
 */
export class EvidenceLimitReached extends Failure.declined<EvidenceLimitReached>()(
  'EvidenceLimitReached',
  'evidenceLimitReached',
  { maxCount: Schema.Number },
  {
    message: ({ maxCount }) => `an order holds at most ${maxCount} receipts`,
  },
) {}

/**
 * A return on an order that has nothing to give back: not handed over yet, or
 * already returned whole (ADR 0089 §1). A cancellation is the way back for an
 * order still on its way.
 */
export class OrderNotReturnable extends Failure.conflict<OrderNotReturnable>()(
  'OrderNotReturnable',
  'orderNotReturnable',
  { orderId: Schema.String, standing: Schema.String },
  {
    message: ({ standing }) => `an order in '${standing}' takes no return`,
  },
) {}

/** A second request while one is still open on the order (ADR 0090 §1). */
export class ReturnRequestOpen extends Failure.conflict<ReturnRequestOpen>()(
  'ReturnRequestOpen',
  'returnRequestOpen',
  { orderId: Schema.String },
  {
    message: () =>
      'this order already has a return request waiting for the seller',
  },
) {}

/**
 * A decision on a request no longer open: another person decided it first,
 * or the buyer withdrew it (ADR 0090 §3).
 */
export class ReturnRequestDecided extends Failure.conflict<ReturnRequestDecided>()(
  'ReturnRequestDecided',
  'returnRequestDecided',
  { requestId: Schema.String, standing: Schema.String },
  {
    message: ({ standing }) => `the request is already ${standing}`,
  },
) {}

/** A return past the window the vendor takes goods back in (ADR 0089 §1). */
export class ReturnWindowClosed extends Failure.conflict<ReturnWindowClosed>()(
  'ReturnWindowClosed',
  'returnWindowClosed',
  { orderId: Schema.String, windowDays: Schema.Number },
  {
    message: ({ windowDays }) =>
      `goods come back within ${String(windowDays)} days of the sale`,
  },
) {}

/**
 * A return of more of a line than is still the customer's — sold, less what
 * earlier returns took. Or a return that names no line, or one twice, or one
 * worth nothing: a free line, or a part of one too small to price.
 */
export class ReturnInvalid extends Failure.invalid<ReturnInvalid>()(
  'ReturnInvalid',
  'returnInvalid',
  {
    problem: Schema.Literals([
      'empty',
      'duplicate',
      'unknownLine',
      'exceeds',
      'noValue',
    ]),
    itemIndex: Schema.optional(Schema.Number),
  },
  {
    message: ({ problem, itemIndex }) =>
      `the return is refused (${problem}${itemIndex === undefined ? '' : ` at line ${String(itemIndex)}`})`,
  },
) {}

/**
 * A return priced against a line that another return has moved since
 * (ADR 0089 §2): its shares would no longer sum to the sale. Reading the order
 * again and returning what is left is the remedy.
 */
export class ReturnStale extends Failure.conflict<ReturnStale>()(
  'ReturnStale',
  'returnStale',
  { orderId: Schema.String },
  {
    message: () => 'another return moved this order; read it again',
  },
) {}

/**
 * A seller's adjustment is waiting for the buyer, or running: the order's
 * lines may still move, so its payment is not confirmed until the buyer
 * answered (ADR 0092 §3).
 */
export class AdjustmentPending extends Failure.conflict<AdjustmentPending>()(
  'AdjustmentPending',
  'adjustmentPending',
  { orderId: Schema.String },
  {
    message: ({ orderId }) =>
      `order ${orderId} has an adjustment the buyer has not answered`,
  },
) {}

/**
 * An adjustment the order can no longer take: one is running, or one was
 * applied already — one adjustment applies per order (ADR 0092 §2).
 */
export class AdjustmentClosed extends Failure.conflict<AdjustmentClosed>()(
  'AdjustmentClosed',
  'adjustmentClosed',
  { orderId: Schema.String, standing: Schema.String },
  {
    message: ({ standing }) =>
      `an order whose adjustment is '${standing}' takes no other`,
  },
) {}

/** A buyer answering an adjustment nobody proposed, or one answered already. */
export class NoAdjustmentProposed extends Failure.conflict<NoAdjustmentProposed>()(
  'NoAdjustmentProposed',
  'noAdjustmentProposed',
  { orderId: Schema.String },
  {
    message: ({ orderId }) => `order ${orderId} has no adjustment to answer`,
  },
) {}

/**
 * A line that is not measured at the counter: a presentation draws on its
 * base's stock and a kit on its components (ADR 0092 §2).
 */
export class LineNotAdjustable extends Failure.invalid<LineNotAdjustable>()(
  'LineNotAdjustable',
  'lineNotAdjustable',
  { itemIndex: Schema.Number },
  {
    message: ({ itemIndex }) =>
      `line ${String(itemIndex)} holds no stock of its own to adjust`,
  },
) {}

/**
 * A measured quantity further from the ordered one than the seller may move
 * it, `order.adjustMaxPercent` either way (ADR 0092 §2).
 */
export class AdjustmentOutOfRange extends Failure.invalid<AdjustmentOutOfRange>()(
  'AdjustmentOutOfRange',
  'adjustmentOutOfRange',
  {
    itemIndex: Schema.Number,
    minimum: Schema.Number,
    maximum: Schema.Number,
  },
  {
    message: ({ itemIndex, minimum, maximum }) =>
      `line ${String(itemIndex)} may be adjusted between ${String(minimum)} and ${String(maximum)}`,
  },
) {}

/**
 * An order that has not reached its buyer takes no rating
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)):
 * a rating is of goods received.
 */
export class OrderNotRatable extends Failure.conflict<OrderNotRatable>()(
  'OrderNotRatable',
  'orderNotRatable',
  { orderId: Schema.String, standing: Schema.String },
  {
    message: ({ standing }) => `an order in '${standing}' takes no rating`,
  },
) {}

/** A rating of a product the order did not sell. */
export class RatingLineUnknown extends Failure.invalid<RatingLineUnknown>()(
  'RatingLineUnknown',
  'ratingLineUnknown',
  { offeringId: Schema.String },
  {
    message: ({ offeringId }) => `the order sold no '${offeringId}' to rate`,
  },
) {}
