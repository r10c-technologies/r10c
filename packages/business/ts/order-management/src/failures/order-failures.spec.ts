import { isFailure } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import {
  AdjustmentClosed,
  AdjustmentOutOfRange,
  AdjustmentPending,
  CancelNotAuthorized,
  EvidenceLimitReached,
  EvidenceTooLarge,
  EvidenceTypeRefused,
  InvalidPaymentDetails,
  LineNotAdjustable,
  NoAdjustmentProposed,
  OrderNotAwaitingPayment,
  OrderNotCancellable,
  OrderNotRatable,
  OrderNotReturnable,
  OrderNotTransitionable,
  PaymentPending,
  RatingLineUnknown,
  ReceiptClosed,
  ReturnInvalid,
  ReturnRequestDecided,
  ReturnRequestOpen,
  ReturnStale,
  ReturnWindowClosed,
} from './order-failures.js';

describe('a receipt past its window (#826)', () => {
  it('is a conflict said plainly', () => {
    const closed = new ReceiptClosed();

    expect([closed.code, closed.category, closed.message]).toEqual([
      'receiptClosed',
      'conflict',
      'this receipt can no longer be opened',
    ]);
  });
});

describe('the order refusals', () => {
  it('are typed failures with the codes the errors catalog renders', () => {
    const refusals = [
      new OrderNotCancellable({ orderId: 'o', reason: 'past cancelling' }),
      new OrderNotTransitionable({
        orderId: 'o',
        standing: 'pending',
        transition: 'close-fulfilled',
      }),
      new PaymentPending({ orderId: 'o' }),
      new CancelNotAuthorized(),
      new OrderNotAwaitingPayment({ orderId: 'o', standing: 'cancelled' }),
      new InvalidPaymentDetails({ field: 'url', reason: 'https only' }),
      new EvidenceTypeRefused(),
      new EvidenceTooLarge({ maxBytes: 5 }),
      new EvidenceLimitReached({ maxCount: 3 }),
    ];

    expect(refusals.every(isFailure)).toBe(true);
    expect(refusals.map(refusal => [refusal.code, refusal.category])).toEqual([
      ['orderNotCancellable', 'conflict'],
      ['orderNotTransitionable', 'conflict'],
      ['paymentPending', 'conflict'],
      ['cancelNotAuthorized', 'unauthenticated'],
      ['orderNotAwaitingPayment', 'conflict'],
      ['invalidPaymentDetails', 'invalid'],
      ['evidenceTypeRefused', 'invalid'],
      ['evidenceTooLarge', 'invalid'],
      ['evidenceLimitReached', 'declined'],
    ]);
    expect(refusals.map(refusal => refusal.message)).toEqual([
      'past cancelling',
      "an order in 'pending' cannot close-fulfilled",
      'the payment is still being confirmed',
      'the order cannot be cancelled from here',
      "an order in 'cancelled' is not waiting for its payment",
      'https only',
      'a receipt is a JPEG, PNG, WebP or PDF file',
      'a receipt is at most 5 bytes',
      'an order holds at most 3 receipts',
    ]);
  });

  it('say why a return is refused', () => {
    const refusals = [
      new OrderNotReturnable({ orderId: 'o', standing: 'dispatched' }),
      new ReturnWindowClosed({ orderId: 'o', windowDays: 30 }),
      new ReturnInvalid({ problem: 'empty' }),
      new ReturnInvalid({ problem: 'exceeds', itemIndex: 2 }),
      new ReturnStale({ orderId: 'o' }),
      new ReturnRequestOpen({ orderId: 'o' }),
      new ReturnRequestDecided({ requestId: 'r', standing: 'declined' }),
    ];

    expect(refusals.map(refusal => [refusal.code, refusal.message])).toEqual([
      ['orderNotReturnable', "an order in 'dispatched' takes no return"],
      ['returnWindowClosed', 'goods come back within 30 days of the sale'],
      ['returnInvalid', 'the return is refused (empty)'],
      ['returnInvalid', 'the return is refused (exceeds at line 2)'],
      ['returnStale', 'another return moved this order; read it again'],
      [
        'returnRequestOpen',
        'this order already has a return request waiting for the seller',
      ],
      ['returnRequestDecided', 'the request is already declined'],
    ]);
  });

  it('say why an adjustment is refused', () => {
    const refusals = [
      new AdjustmentPending({ orderId: 'o' }),
      new AdjustmentClosed({ orderId: 'o', standing: 'applied' }),
      new NoAdjustmentProposed({ orderId: 'o' }),
      new LineNotAdjustable({ itemIndex: 1 }),
      new AdjustmentOutOfRange({ itemIndex: 0, minimum: 2125, maximum: 2875 }),
    ];

    expect(
      refusals.map(refusal => [
        refusal.code,
        refusal.category,
        refusal.message,
      ]),
    ).toEqual([
      [
        'adjustmentPending',
        'conflict',
        'order o has an adjustment the buyer has not answered',
      ],
      [
        'adjustmentClosed',
        'conflict',
        "an order whose adjustment is 'applied' takes no other",
      ],
      [
        'noAdjustmentProposed',
        'conflict',
        'order o has no adjustment to answer',
      ],
      [
        'lineNotAdjustable',
        'invalid',
        'line 1 holds no stock of its own to adjust',
      ],
      [
        'adjustmentOutOfRange',
        'invalid',
        'line 0 may be adjusted between 2125 and 2875',
      ],
    ]);
  });

  it('say why a rating is refused (ADR 0094)', () => {
    expect(
      [
        new OrderNotRatable({ orderId: 'o', standing: 'dispatched' }),
        new RatingLineUnknown({ offeringId: 'x' }),
      ].map(refusal => [refusal.code, refusal.message]),
    ).toEqual([
      ['orderNotRatable', "an order in 'dispatched' takes no rating"],
      ['ratingLineUnknown', "the order sold no 'x' to rate"],
    ]);
  });
});
