// Declares adjust-lines, whose availability is asked beside the payment's.
import '../order-adjustment/order-adjustment.uc.js';

import { describeEntityUseCases, isUseCaseAvailable } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { ProductOrder } from '../../entities/product-order/index.js';
import {
  CONFIRM_PAYMENT,
  ConfirmPaymentUC,
  SET_PAYMENT_LINK,
  SetPaymentLinkUC,
} from './payment-link.uc.js';

describe('the payment-link verbs', () => {
  it('derive their permissions from the entity and the verb', () => {
    expect(CONFIRM_PAYMENT).toBe(
      'order-management:product-order:confirm-payment',
    );
    expect(SET_PAYMENT_LINK).toBe(
      'order-management:product-order:set-payment-link',
    );
  });

  it('are offered only while the order waits for its payment, and its lines are settled', () => {
    const useCases = describeEntityUseCases(ProductOrder);
    const offered = (key: string, record: object) =>
      isUseCaseAvailable(
        useCases.find(useCase => useCase.key === key) ?? {},
        record,
      );
    expect(
      useCases.find(useCase => useCase.key === 'set-payment-link'),
    ).toMatchObject({
      binding: 'entity',
      availableWhen: { member: 'status', in: ['awaiting-payment'] },
    });
    const waiting = { status: 'awaiting-payment' };
    expect(offered('confirm-payment', waiting)).toBe(true);
    expect(offered('confirm-payment', { status: 'paid' })).toBe(false);
    // Not while the buyer has an adjustment to answer, or it runs (ADR 0092 §3).
    for (const adjustmentStatus of ['proposed', 'accepted'])
      expect(offered('confirm-payment', { ...waiting, adjustmentStatus })).toBe(
        false,
      );
    for (const adjustmentStatus of ['applied', 'rejected', 'failed'])
      expect(offered('confirm-payment', { ...waiting, adjustmentStatus })).toBe(
        true,
      );
    // One adjustment per order: none once one runs or ran (ADR 0092 §2).
    expect(offered('adjust-lines', waiting)).toBe(true);
    for (const adjustmentStatus of ['proposed', 'rejected', 'failed'])
      expect(offered('adjust-lines', { ...waiting, adjustmentStatus })).toBe(
        true,
      );
    for (const adjustmentStatus of ['accepted', 'applied'])
      expect(offered('adjust-lines', { ...waiting, adjustmentStatus })).toBe(
        false,
      );
  });

  it.each([ConfirmPaymentUC, SetPaymentLinkUC])(
    'allows a waiting order and refuses any other',
    async verb => {
      await expect(
        Effect.runPromise(verb.run({ id: 'o-1', status: 'awaiting-payment' })),
      ).resolves.toBeUndefined();
      const refused = await Effect.runPromise(
        Effect.flip(verb.run({ id: 'o-1', status: 'cancelled' })),
      );
      expect(refused).toMatchObject({
        code: 'orderNotAwaitingPayment',
        orderId: 'o-1',
        standing: 'cancelled',
      });
    },
  );
});
