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

const claim = (eventId: string, consumer: string) => ({ consumer, eventId });

const placed = (subject: PurchaseAffinity, one: OrderOfferings) =>
  run(
    subject.placed(
      claim(`${one.orderId}:placed`, 'marketplace.order.placed'),
      one,
    ),
  );

const paid = (subject: PurchaseAffinity, orderId: string) =>
  run(
    subject.paid(
      claim(`p-${orderId}#${orderId}`, 'marketplace.payment.captured'),
      orderId,
    ),
  );

const cancelled = (subject: PurchaseAffinity, orderId: string) =>
  run(
    subject.cancelled(
      claim(`${orderId}:cancelled`, 'marketplace.order.cancelled'),
      orderId,
    ),
  );

/** Placed and paid: a sale that stood. */
const sold = async (subject: PurchaseAffinity, one: OrderOfferings) => {
  await placed(subject, one);
  await paid(subject, one.orderId);
};

const companions = (
  subject: PurchaseAffinity,
  offeringId: string,
  minOrders = 1,
  limit = 8,
) => run(subject.companionsOf(offeringId, { minOrders, limit }));

/**
 * What every {@link PurchaseAffinity} must guarantee, through the port alone
 * (ADR 0063, ADR 0087 §4): an order counts once, only once it is paid, in
 * whichever order its three messages arrive. What it cannot prove is two
 * folds racing on one pair: that is the live burst's (#793).
 */
export const describePurchaseAffinityContract = (
  name: string,
  make: () => Promise<PurchaseAffinity>,
) =>
  describe(`${name} honours the PurchaseAffinity contract`, () => {
    it('counts a pair both ways, most often first, above the threshold', async () => {
      const subject = await make();
      await sold(subject, order('o-1', ['case', 'film', 'charger']));
      await sold(subject, order('o-2', ['case', 'film']));

      expect(await companions(subject, 'case')).toEqual(['film', 'charger']);
      expect(await companions(subject, 'film')).toEqual(['case', 'charger']);
      expect(await companions(subject, 'case', 2)).toEqual(['film']);
      expect(await companions(subject, 'case', 1, 1)).toEqual(['film']);
      expect(await companions(subject, 'nothing')).toEqual([]);
    });

    it('counts nothing for an order placed and never paid', async () => {
      const subject = await make();

      expect(await placed(subject, order('o-1', ['case', 'film']))).toBe(
        'recorded',
      );
      expect(await companions(subject, 'case')).toEqual([]);
    });

    it('counts a payment that arrived before its placement once the lines do', async () => {
      const subject = await make();

      expect(await paid(subject, 'o-1')).toBe('awaitingLines');
      expect(await placed(subject, order('o-1', ['case', 'film']))).toBe(
        'counted',
      );
      expect(await companions(subject, 'case')).toEqual(['film']);
    });

    it('keeps one vendor’s pairs apart from another’s', async () => {
      const subject = await make();
      await sold(subject, order('o-1', ['case', 'film'], 'acme'));
      await sold(subject, order('o-2', ['case', 'cable'], 'other'));

      expect(await companions(subject, 'case')).toEqual(
        expect.arrayContaining(['film', 'cable']),
      );
      expect(await companions(subject, 'film')).toEqual(['case']);
      expect(await companions(subject, 'cable')).toEqual(['case']);
    });

    it('counts a redelivered message once, and an order once under a second message id', async () => {
      const subject = await make();
      const one = order('o-1', ['case', 'film']);
      await placed(subject, one);

      expect(await placed(subject, one)).toBe('duplicate');
      expect(
        await run(
          subject.placed(claim('again', 'marketplace.order.placed'), one),
        ),
      ).toBe('duplicate');
      expect(await paid(subject, 'o-1')).toBe('counted');
      expect(await paid(subject, 'o-1')).toBe('duplicate');
      expect(
        await run(
          subject.paid(claim('again', 'marketplace.payment.captured'), 'o-1'),
        ),
      ).toBe('duplicate');
      expect(await companions(subject, 'case', 2)).toEqual([]);
      expect(await companions(subject, 'case')).toEqual(['film']);
    });

    it('takes back a paid order cancelled, once', async () => {
      const subject = await make();
      await sold(subject, order('o-1', ['case', 'film']));

      expect(await cancelled(subject, 'o-1')).toBe('uncounted');
      expect(await cancelled(subject, 'o-1')).toBe('duplicate');
      expect(
        await run(
          subject.cancelled(
            claim('again', 'marketplace.order.cancelled'),
            'o-1',
          ),
        ),
      ).toBe('duplicate');
      expect(await companions(subject, 'case')).toEqual([]);
    });

    it('counts nothing for an order cancelled before it was paid, or before it arrived', async () => {
      const subject = await make();
      await placed(subject, order('o-1', ['case', 'film']));

      expect(await cancelled(subject, 'o-1')).toBe('tombstoned');
      expect(await paid(subject, 'o-1')).toBe('cancelledFirst');
      expect(await cancelled(subject, 'o-2')).toBe('tombstoned');
      expect(await placed(subject, order('o-2', ['case', 'film']))).toBe(
        'cancelledFirst',
      );
      expect(await paid(subject, 'o-2')).toBe('cancelledFirst');
      expect(await companions(subject, 'case')).toEqual([]);
    });
  });
