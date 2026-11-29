import type { OrderOfferings } from '@r10c/business-ts-order-contracts';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { PurchaseAffinity } from '../ports/purchase-affinity';

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const order = (
  orderId: string,
  offeringIds: string[],
  vendorId = 'acme',
): OrderOfferings => ({ orderId, vendorId, offeringIds });

const claim = (eventId: string, consumer = 'marketplace.order.placed') => ({
  consumer,
  eventId,
});

const placed = (subject: PurchaseAffinity, one: OrderOfferings) =>
  run(subject.placed(claim(`${one.orderId}:placed`), one));

const cancelled = (subject: PurchaseAffinity, one: OrderOfferings) =>
  run(
    subject.cancelled(
      claim(`${one.orderId}:cancelled`, 'marketplace.order.cancelled'),
      one,
    ),
  );

const companions = (
  subject: PurchaseAffinity,
  offeringId: string,
  minOrders = 1,
  limit = 8,
) => run(subject.companionsOf(offeringId, { minOrders, limit }));

/**
 * What every {@link PurchaseAffinity} must guarantee, through the port alone
 * (ADR 0063, ADR 0087 §4). What it cannot prove is two folds racing on one
 * pair: that is the live burst's (#793).
 */
export const describePurchaseAffinityContract = (
  name: string,
  make: () => Promise<PurchaseAffinity>,
) =>
  describe(`${name} honours the PurchaseAffinity contract`, () => {
    it('counts a pair both ways, most often first, above the threshold', async () => {
      const subject = await make();
      await placed(subject, order('o-1', ['case', 'film', 'charger']));
      await placed(subject, order('o-2', ['case', 'film']));

      expect(await companions(subject, 'case')).toEqual(['film', 'charger']);
      expect(await companions(subject, 'film')).toEqual(['case', 'charger']);
      expect(await companions(subject, 'case', 2)).toEqual(['film']);
      expect(await companions(subject, 'case', 1, 1)).toEqual(['film']);
      expect(await companions(subject, 'nothing')).toEqual([]);
    });

    it('keeps one vendor’s pairs apart from another’s', async () => {
      const subject = await make();
      await placed(subject, order('o-1', ['case', 'film'], 'acme'));
      await placed(subject, order('o-2', ['case', 'cable'], 'other'));

      expect(await companions(subject, 'case')).toEqual(
        expect.arrayContaining(['film', 'cable']),
      );
      expect(await companions(subject, 'film')).toEqual(['case']);
      expect(await companions(subject, 'cable')).toEqual(['case']);
    });

    it('counts a redelivered placement once', async () => {
      const subject = await make();
      const one = order('o-1', ['case', 'film']);

      expect(await placed(subject, one)).toBe('counted');
      expect(await placed(subject, one)).toBe('duplicate');
      expect(await companions(subject, 'case', 2)).toEqual([]);
    });

    it('counts an order once even under a second message id', async () => {
      const subject = await make();
      const one = order('o-1', ['case', 'film']);
      await placed(subject, one);

      expect(await run(subject.placed(claim('another'), one))).toBe(
        'duplicate',
      );
      expect(await companions(subject, 'case', 2)).toEqual([]);
    });

    it('takes back a cancelled order, once', async () => {
      const subject = await make();
      const one = order('o-1', ['case', 'film']);
      await placed(subject, one);

      expect(await cancelled(subject, one)).toBe('uncounted');
      expect(await cancelled(subject, one)).toBe('duplicate');
      expect(
        await run(
          subject.cancelled(
            claim('another', 'marketplace.order.cancelled'),
            one,
          ),
        ),
      ).toBe('duplicate');
      expect(await companions(subject, 'case')).toEqual([]);
    });

    it('counts nothing for a placement whose cancellation arrived first', async () => {
      const subject = await make();
      const one = order('o-1', ['case', 'film']);

      expect(await cancelled(subject, one)).toBe('tombstoned');
      expect(await placed(subject, one)).toBe('cancelledFirst');
      expect(await companions(subject, 'case')).toEqual([]);
    });
  });
