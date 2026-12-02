import { Invalid } from '@entifix/core';
import { Effect, Result } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  PAYMENT_CAPTURED,
  PAYMENT_REFUNDED,
  paymentCapturedEvent,
  paymentEventId,
  type PaymentOutcome,
  paymentRefundedEvent,
  readPaymentOutcome,
} from './payment-outcome.js';

const captured: PaymentOutcome = {
  paymentId: 'pay-1',
  groupId: 'group-1',
  allocations: [
    {
      orderId: 'order-1',
      vendorId: 'vendor-1',
      amount: 10_000,
      taxableBase: 0,
      taxAmount: 0,
      taxRegime: 'general',
    },
    {
      orderId: 'order-2',
      vendorId: 'vendor-2',
      amount: 2_500,
      taxableBase: 0,
      taxAmount: 0,
      taxRegime: 'general',
    },
  ],
  amount: 12_500,
  currency: 'GTQ',
  paymentMethod: 'card',
  decidedAt: '2026-01-01T00:00:00.000Z',
};

const read = (data: unknown) =>
  Effect.runSync(Effect.result(readPaymentOutcome(data)));

describe('paymentEventId', () => {
  /**
   * ⚠️ The member that makes an authorization and a later capture two messages
   * rather than one redelivered twice.
   */
  it('keys on the payment and the moment, never the payment alone', () => {
    expect(paymentEventId(captured)).toBe('pay-1:2026-01-01T00:00:00.000Z');
    expect(
      paymentEventId({ ...captured, decidedAt: '2026-01-02T00:00:00.000Z' }),
    ).not.toBe(paymentEventId(captured));
  });
});

describe('the two event builders', () => {
  it('names the event and signs it with the emitting slice', () => {
    expect(paymentCapturedEvent(captured, 'payment')).toMatchObject({
      name: PAYMENT_CAPTURED,
      source: 'payment',
      at: captured.decidedAt,
      data: captured,
    });
    expect(paymentRefundedEvent(captured, 'payment').name).toBe(
      PAYMENT_REFUNDED,
    );
  });

  /**
   * The refund's decision time is its own, so the deduplication key differs from
   * the capture it reverses even though both name the same payment.
   */
  it('deduplicates a refund apart from the capture it reverses', () => {
    const refunded: PaymentOutcome = {
      ...captured,
      decidedAt: '2026-01-03T00:00:00.000Z',
      refundId: 'ref-1',
    };

    expect(paymentEventId(refunded)).not.toBe(paymentEventId(captured));
    expect(paymentRefundedEvent(refunded, 'payment').data.refundId).toBe(
      'ref-1',
    );
  });

  it('deduplicates a refund apart from its capture even when both were decided in the same millisecond', () => {
    const refunded: PaymentOutcome = { ...captured, refundId: 'ref-1' };

    expect(paymentEventId(refunded)).toBe('pay-1:refund:ref-1');
    expect(paymentEventId(refunded)).not.toBe(paymentEventId(captured));
  });

  /** The group, not the payment — it is what ties the whole flow together. */
  it('correlates on the checkout group', () => {
    expect(paymentCapturedEvent(captured, 'payment').correlationId).toBe(
      'group-1',
    );
  });
});

describe('readPaymentOutcome', () => {
  it('reads a well-formed payload', () => {
    const outcome = read({ ...captured });
    expect(Result.isSuccess(outcome)).toBe(true);
    expect(Result.getOrThrow(outcome)).toEqual({
      ...captured,
      channelId: undefined,
      providerReference: undefined,
      failureReason: undefined,
      refundId: undefined,
      refundCause: undefined,
      returnId: undefined,
    });
  });

  it('reads why a refund was made, and the return it was for', () => {
    expect(
      Result.getOrThrow(
        read({
          ...captured,
          refundId: 'ref-1',
          refundCause: 'return',
          returnId: 'ret-1',
        }),
      ),
    ).toMatchObject({ refundCause: 'return', returnId: 'ret-1' });
    expect(
      Result.getOrThrow(read({ ...captured, refundCause: 'gift' })).refundCause,
    ).toBeUndefined();
  });

  it('rejects an outcome that allocates the money to no order', () => {
    expect(Result.isFailure(read({ ...captured, allocations: [] }))).toBe(true);
    expect(
      Result.isFailure(
        read({ ...captured, allocations: [{ orderId: 'order-1' }] }),
      ),
    ).toBe(true);
  });

  it('rejects a payload that is not an object', () => {
    expect(Result.isFailure(read('pay-1'))).toBe(true);
    expect(Result.isFailure(read(null))).toBe(true);
  });

  it('names every member it is missing, rather than the first', () => {
    const outcome = read({ amount: 1 });
    expect(Result.isFailure(outcome)).toBe(true);
    const failure = Result.isFailure(outcome) ? outcome.failure : undefined;
    // A typed `invalid` failure, so the bus quarantines it at once.
    expect(failure).toBeInstanceOf(Invalid);
    const message =
      failure instanceof Invalid
        ? failure.errors.map(error => error.detail).join(' ')
        : '';
    expect(message).toContain('paymentId');
    expect(message).toContain('groupId');
    expect(message).toContain('allocations');
    expect(message).toContain('currency');
    expect(message).toContain('paymentMethod');
    expect(message).toContain('decidedAt');
  });

  /**
   * ⚠️ `NaN` is a `number`. A lenient check would let it through, and it would
   * reach Mongo, store, and settle as an amount owed to a vendor.
   */
  it('rejects a NaN amount', () => {
    expect(Result.isFailure(read({ ...captured, amount: Number.NaN }))).toBe(
      true,
    );
  });

  /**
   * ⚠️ The round-trip case. The driver writes `undefined` as BSON `null`, so a
   * member built absent on the emitting side arrives here as `null` — and
   * rejecting it would quarantine a message this package itself produced.
   */
  it('folds every absent form of an optional member to undefined', () => {
    const outcome = read({
      ...captured,
      channelId: null,
      providerReference: '',
      failureReason: undefined,
      refundId: null,
    });
    expect(Result.getOrThrow(outcome)).toMatchObject({
      channelId: undefined,
      providerReference: undefined,
      failureReason: undefined,
      refundId: undefined,
    });
  });

  it('keeps the optional members it is given', () => {
    const outcome = read({
      ...captured,
      channelId: 'counter-1',
      providerReference: 'psp-9',
      failureReason: 'insufficient funds',
    });
    expect(Result.getOrThrow(outcome)).toMatchObject({
      channelId: 'counter-1',
      providerReference: 'psp-9',
      failureReason: 'insufficient funds',
    });
  });
});
