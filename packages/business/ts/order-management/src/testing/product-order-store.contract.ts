import { ORDER_NUMBER } from '@r10c/business-ts-order-contracts';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../entities/checkout-group';
import { ProductOrder } from '../entities/product-order';
import { ProductReturn } from '../entities/product-return';
import type {
  CheckoutGroupStore,
  ProductOrderStore,
} from '../ports/product-order-store';
import { checkoutContactOf } from '../values/checkout-contact';
import { GroupTotal } from '../values/group-total';
import { AdjustedLine } from '../values/order-adjustment';
import { OrderItem } from '../values/order-item';
import { PaymentEvidence } from '../values/payment-evidence';
import { returnLineOf } from '../values/return-share';

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

/** One receipt's record, as the evidence flow builds it. */
const anEvidence = (id: string, objectKey: string) =>
  Object.assign(new PaymentEvidence(), {
    id,
    objectKey,
    contentType: 'image/png',
    byteSize: 4,
    sha256: 'ab',
    attachedBy: 'buyer',
    attachedAt: new Date('2026-11-01T10:00:00Z'),
  });

const GROUP = 'grp-1';

const aGroup = (id = GROUP) =>
  Object.assign(new CheckoutGroup(), {
    id,
    buyerId: 'buyer-1',
    totals: [new GroupTotal(40, 'GTQ')],
    placedAt: new Date('2026-10-26T09:00:00.000Z'),
  });

const anOrder = (id: string, vendorId = 'v-1', groupId = GROUP) =>
  Object.assign(new ProductOrder('buyer-1'), {
    id,
    vendorId,
    groupId,
    paymentMethod: 'card',
    status: 'pending',
    currency: 'GTQ',
    items: [new OrderItem('o-1', 'Lámpara Aurora', 2, 10, 'GTQ')],
  });

const CONTACT = checkoutContactOf({
  name: 'Ana López',
  phone: '+50255551234',
  email: 'ana@correo.com',
  destination: {
    departamento: '01',
    municipio: '0108',
    addressLine: '5a avenida 12-34',
  },
});

/** A group with a buyer to reach, whose receipt window ends at `endsAt`. */
const aContactedGroup = (endsAt: Date, id = GROUP) =>
  Object.assign(aGroup(id), {
    contact: [CONTACT],
    receiptEndsAt: endsAt,
  });

const ENDED = new Date('2026-11-01T00:00:00.000Z');
const SWEPT_AT = new Date('2026-11-02T00:00:00.000Z');

const paid = { consumer: 'order', eventId: 'e-1' };

const DUE = new Date('2026-10-28T09:00:00.000Z');
const BEFORE_DUE = new Date('2026-10-28T08:59:59.000Z');
const AFTER_DUE = new Date('2026-10-28T09:00:01.000Z');
const CONFIRMATION = {
  reference: 'AUTH-123',
  confirmedBy: 'staff-1',
  confirmedAt: new Date('2026-10-27T15:00:00.000Z'),
};
const LINK = {
  url: 'https://pay.example/a',
  providerKey: 'other',
  providerName: 'Mi banco',
  setBy: 'staff-1',
  setAt: new Date('2026-10-26T12:00:00.000Z'),
};
const PROPOSAL = {
  id: 'adj-1',
  lines: [
    Object.assign(new AdjustedLine(), {
      itemIndex: 0,
      previousQuantity: 2,
      quantity: 3,
      lineTotal: 15,
    }),
  ],
  totalAmount: 15,
  proposedBy: 'staff-1',
  proposedAt: new Date('2026-10-26T09:30:00.000Z'),
};
const APPLICATION = {
  adjustmentId: 'adj-1',
  linesRevision: 0,
  lines: [
    {
      itemIndex: 0,
      quantity: 3,
      lineTotal: 15,
      taxableBase: 13,
      taxAmount: 2,
      taxRate: 1200,
    },
  ],
  netAmount: 13,
  taxAmount: 2,
  totalAmount: 15,
};
const PAID_AT = '2026-10-26T10:00:00.000Z';
const TRIED_AT = new Date('2026-10-26T10:01:00.000Z');
const RETRY_BEFORE = new Date('2026-10-26T10:00:30.000Z');
const LATER = new Date('2026-10-26T10:05:00.000Z');
const DOCUMENT = {
  type: 'FACT',
  authorization: 'AUTH-1',
  series: 'SER1',
  number: '42',
  certifiedAt: TRIED_AT,
} as const;
const ANNULMENT = { authorization: 'VOID-1', voidedAt: LATER };

/** A return of `quantity` of the order's first line, priced as it stands. */
const aReturn = (order: ProductOrder, id: string, quantity: number) =>
  Object.assign(new ProductReturn(), {
    id,
    orderId: String(order.id),
    orderNumber: order.number,
    vendorId: order.vendorId,
    groupId: order.groupId,
    paymentMethod: order.paymentMethod,
    lines: [returnLineOf(order.items[0] as OrderItem, 0, quantity)],
    amount: 0,
    currency: 'GTQ',
    reason: 'Talla equivocada',
    recordedBy: 'staff-1',
    recordedAt: TRIED_AT,
  });

const CREDIT_NOTE = {
  ...DOCUMENT,
  type: 'NCRE',
  authorization: 'NC-1',
} as const;

/** The two stores over one `order` store, as one world. */
export interface OrderStores {
  readonly orders: ProductOrderStore;
  readonly groups: CheckoutGroupStore;
}

/**
 * What every pair of order stores must guarantee, through the ports alone.
 * - A group opens once; an order is placed only into a group that exists, and
 *   joins it; removing the order takes it out again.
 * - An order moves only along its lifecycle, each move conditional on the
 *   statuses it is legal from; a claim releases back to where it came from.
 * - A payment event is folded once.
 *
 * `make` returns fresh, empty stores.
 *
 * Deliberately not asserted: two concurrent cancellation claims producing one
 * winner, which is the conditional write against a real server (ADR 0063).
 */
export const describeProductOrderStoreContract = (
  name: string,
  make: () => OrderStores | Promise<OrderStores>,
) => {
  describe(`${name} honours the order store contract`, () => {
    const placed = async () => {
      const stores = await make();
      await run(stores.groups.open(aGroup(), undefined));
      await run(stores.orders.place(anOrder('ord-1'), undefined));
      return stores;
    };

    it('opens a group once, and answers a redelivery with the first', async () => {
      const { groups } = await make();

      const opened = await run(groups.open(aGroup(), 'g-1'));
      const again = await run(groups.open(aGroup('grp-2'), 'g-1'));

      expect(opened).toMatchObject({ _tag: 'opened', group: { id: GROUP } });
      expect(again).toMatchObject({ _tag: 'replayed', group: { id: GROUP } });
      expect(await run(groups.get(GROUP))).toMatchObject({
        buyerId: 'buyer-1',
        totals: [{ amount: 40, currency: 'GTQ' }],
      });
      expect(await run(groups.get('grp-2'))).toBeUndefined();
    });

    const AT = new Date('2026-10-26T09:00:00.000Z');
    const later = (seconds: number) => new Date(AT.getTime() + seconds * 1000);
    const grant = (digest: string, sentAt = AT) => ({
      digest,
      expiresAt: later(3600),
      sentAt,
    });

    it('stores an access link, and lets the interval refuse a second one', async () => {
      const { groups } = await make();
      await run(groups.open(aGroup(), undefined));

      const first = await run(groups.issueAccess(GROUP, grant('d-1')));
      const tooSoon = await run(
        groups.issueAccess(GROUP, grant('d-2', later(10)), later(-300)),
      );
      const afterInterval = await run(
        groups.issueAccess(GROUP, grant('d-3', later(400)), later(100)),
      );
      const missing = await run(groups.issueAccess('nobody', grant('d-4')));

      expect([first?.id, first?.accessDigest]).toEqual([GROUP, 'd-1']);
      expect(tooSoon).toBeUndefined();
      expect(afterInterval?.accessDigest).toBe('d-3');
      expect(missing).toBeUndefined();
      const stored = await run(groups.get(GROUP));
      expect(stored?.accessDigest).toBe('d-3');
      expect(stored?.accessSentAt?.getTime()).toBe(later(400).getTime());
    });

    it('stores a link handed out rather than mailed without touching the mailing stamp', async () => {
      const { groups } = await make();
      await run(groups.open(aGroup(), undefined));
      await run(groups.issueAccess(GROUP, grant('d-1')));

      const handed = await run(
        groups.issueAccess(GROUP, { digest: 'd-2', expiresAt: later(3600) }),
      );

      expect(handed?.accessDigest).toBe('d-2');
      const stored = await run(groups.get(GROUP));
      expect(stored?.accessDigest).toBe('d-2');
      expect(stored?.accessSentAt?.getTime()).toBe(AT.getTime());
    });

    it('redeems an access link once, before it expires, into a new cancel digest', async () => {
      const { groups } = await make();
      await run(groups.open(aGroup(), undefined));
      await run(groups.issueAccess(GROUP, grant('d-1')));

      const wrong = await run(groups.redeemAccess('d-x', 'c-new', later(1)));
      const expired = await run(
        groups.redeemAccess('d-1', 'c-new', later(3600)),
      );
      const redeemed = await run(groups.redeemAccess('d-1', 'c-new', later(1)));
      const spent = await run(groups.redeemAccess('d-1', 'c-other', later(2)));

      expect([wrong, expired, redeemed, spent]).toEqual([
        undefined,
        undefined,
        GROUP,
        undefined,
      ]);
      const group = await run(groups.get(GROUP));
      expect(group?.cancelDigest).toBe('c-new');
      expect(group?.accessDigest).toBeUndefined();
      expect(group?.accessExpiresAt).toBeUndefined();
      expect(group?.accessSentAt?.getTime()).toBe(AT.getTime());
    });

    it('finds a group by its own number or by one of its orders’', async () => {
      const { orders, groups } = await placed();
      const group = await run(groups.get(GROUP));
      const order = await run(orders.get('ord-1'));

      expect((await run(groups.findByNumber(String(group?.number))))?.id).toBe(
        GROUP,
      );
      expect((await run(groups.findByNumber(String(order?.number))))?.id).toBe(
        GROUP,
      );
      expect(await run(groups.findByNumber('ZZZZ-ZZZZ'))).toBeUndefined();
    });

    it('removes the contact of an ended receipt whose orders are all closed, and its remembered copy', async () => {
      const { orders, groups } = await make();
      await run(groups.open(aContactedGroup(ENDED), 'open-1'));
      // Other remembered commands, which the sweep must leave as they are: an
      // order's placement, and another group's opening.
      await run(orders.place(anOrder('ord-1'), 'place-1'));
      await run(
        groups.open(aContactedGroup(new Date('2026-12-01'), 'grp-2'), 'open-2'),
      );
      await run(orders.move('ord-1', 'confirm', undefined));
      await run(orders.move('ord-1', 'mark-dispatched', undefined));
      await run(orders.move('ord-1', 'close-fulfilled', undefined));

      expect(await run(groups.redactEndedReceipts(SWEPT_AT))).toEqual([GROUP]);
      const group = await run(groups.get(GROUP));
      expect(group?.contact).toEqual([]);
      expect(new Date(group?.redactedAt as Date).toISOString()).toBe(
        SWEPT_AT.toISOString(),
      );
      // A redelivered opening is answered with the redacted copy.
      const replayed = await run(groups.open(aContactedGroup(ENDED), 'open-1'));
      expect(replayed).toMatchObject({ _tag: 'replayed' });
      expect((replayed as { group: CheckoutGroup }).group.contact).toEqual([]);
      const other = await run(groups.open(aContactedGroup(ENDED), 'open-2'));
      expect((other as { group: CheckoutGroup }).group.contact).toHaveLength(1);
      // A second pass finds nothing left to remove.
      expect(await run(groups.redactEndedReceipts(SWEPT_AT))).toEqual([]);
    });

    it('keeps the contact while a receipt is open, or while any order is', async () => {
      const { orders, groups } = await make();
      await run(groups.open(aContactedGroup(ENDED), undefined));
      await run(orders.place(anOrder('ord-1'), undefined));
      await run(
        groups.open(
          aContactedGroup(new Date('2026-12-01'), 'grp-2'),
          undefined,
        ),
      );
      await run(orders.place(anOrder('ord-2', 'v-1', 'grp-2'), undefined));
      await run(orders.move('ord-2', 'confirm', undefined));
      await run(orders.move('ord-2', 'mark-dispatched', undefined));
      await run(orders.move('ord-2', 'close-fulfilled', undefined));

      expect(await run(groups.redactEndedReceipts(SWEPT_AT))).toEqual([]);
      expect((await run(groups.get(GROUP)))?.contact).toHaveLength(1);
      expect((await run(groups.get('grp-2')))?.contact).toHaveLength(1);
      expect((await run(groups.get(GROUP)))?.redactedAt).toBeUndefined();
    });

    it('places each vendor’s order into its group, and reads them back together', async () => {
      const { orders, groups } = await make();
      await run(groups.open(aGroup(), undefined));

      const first = await run(orders.place(anOrder('ord-1', 'v-1'), 'c-1'));
      const again = await run(orders.place(anOrder('ord-9', 'v-1'), 'c-1'));
      await run(orders.place(anOrder('ord-2', 'v-2'), 'c-2'));

      expect(first).toMatchObject({ _tag: 'placed', order: { id: 'ord-1' } });
      expect(again).toMatchObject({ _tag: 'replayed', order: { id: 'ord-1' } });
      expect((await run(groups.get(GROUP)))?.orderIds).toEqual([
        'ord-1',
        'ord-2',
      ]);
      expect(
        (await run(orders.forGroup(GROUP))).map(order => order.vendorId),
      ).toEqual(['v-1', 'v-2']);
      expect(await run(orders.get('ord-1'))).toMatchObject({
        vendorId: 'v-1',
        groupId: GROUP,
        paymentMethod: 'card',
        items: [{ offeringId: 'o-1', name: 'Lámpara Aurora', quantity: 2 }],
      });
    });

    it('redraws a group or an order number another record already holds', async () => {
      const { orders, groups } = await make();
      const taken = 'AAAA-AAAA';

      await run(
        groups.open(Object.assign(aGroup(), { number: taken }), undefined),
      );
      const second = await run(
        groups.open(
          Object.assign(aGroup('grp-2'), { number: taken }),
          undefined,
        ),
      );
      await run(
        orders.place(
          Object.assign(anOrder('ord-1'), { number: taken }),
          undefined,
        ),
      );
      const other = await run(
        orders.place(
          Object.assign(anOrder('ord-2'), { number: taken }),
          undefined,
        ),
      );

      const groupNumbers = [
        (await run(groups.get(GROUP)))?.number,
        (await run(groups.get('grp-2')))?.number,
      ];
      const orderNumbers = (await run(orders.forGroup(GROUP))).map(
        order => order.number,
      );
      expect(groupNumbers[0]).toBe(taken);
      expect(groupNumbers[1]).toMatch(ORDER_NUMBER);
      expect(groupNumbers[1]).not.toBe(taken);
      expect(second._tag === 'opened' && second.group.number).toBe(
        groupNumbers[1],
      );
      expect(orderNumbers).toHaveLength(2);
      expect(new Set(orderNumbers).size).toBe(2);
      expect(other._tag === 'placed' && other.order.number).not.toBe(taken);
    });

    it('answers a replayed command with the number it first drew', async () => {
      const { orders, groups } = await make();

      const opened = await run(
        groups.open(Object.assign(aGroup(), { number: 'GRP0-0001' }), 'g-1'),
      );
      const reopened = await run(
        groups.open(Object.assign(aGroup(), { number: 'GRP0-0002' }), 'g-1'),
      );
      await run(
        orders.place(
          Object.assign(anOrder('ord-1'), { number: '0RD0-0001' }),
          'c-1',
        ),
      );
      const replayed = await run(
        orders.place(
          Object.assign(anOrder('ord-9'), { number: '0RD0-0002' }),
          'c-1',
        ),
      );

      expect(opened).toMatchObject({ group: { number: 'GRP0-0001' } });
      expect(reopened).toMatchObject({
        _tag: 'replayed',
        group: { number: 'GRP0-0001' },
      });
      expect(replayed).toMatchObject({
        _tag: 'replayed',
        order: { id: 'ord-1', number: '0RD0-0001' },
      });
    });

    it('refuses an order for a group that was never opened', async () => {
      const { orders } = await make();

      const refused = await run(
        Effect.flip(orders.place(anOrder('ord-1'), undefined)),
      );

      expect(refused).toMatchObject({ code: 'notFound' });
      expect(await run(orders.get('ord-1'))).toBeUndefined();
    });

    it('removes an order once, and its group by the group’s own compensation', async () => {
      const { orders, groups } = await placed();

      expect(await run(orders.remove('ord-1'))).toBe(true);
      expect(await run(orders.remove('ord-1'))).toBe(false);
      expect(await run(orders.get('ord-1'))).toBeUndefined();
      expect(await run(groups.remove(GROUP))).toBe(true);
      expect(await run(groups.remove(GROUP))).toBe(false);
    });

    it('folds a payment once, and only into a pending order', async () => {
      const { orders } = await placed();

      const first = await run(orders.markPaid(paid, 'ord-1', PAID_AT));
      const again = await run(
        orders.markPaid(paid, 'ord-1', '2026-10-26T11:00:00.000Z'),
      );

      expect([first, again]).toEqual(['claimed', 'duplicate']);
      // An order nobody placed is claimed and left alone.
      expect(
        await run(
          orders.markPaid({ ...paid, eventId: 'e-9' }, 'nope', PAID_AT),
        ),
      ).toBe('claimed');
      const order = await run(orders.get('ord-1'));
      expect(order?.status).toBe('paid');
      expect(new Date(order?.paidAt as Date).toISOString()).toBe(PAID_AT);
    });

    it('lists a paid order as due, lets one attempt take it per backoff, and records its document once', async () => {
      const { orders } = await placed();
      const unpaid = await run(orders.fiscalDue(RETRY_BEFORE));
      await run(orders.markPaid(paid, 'ord-1', PAID_AT));
      const due = await run(orders.fiscalDue(RETRY_BEFORE));

      const first = await run(
        orders.claimFiscalAttempt('ord-1', TRIED_AT, RETRY_BEFORE),
      );
      const second = await run(
        orders.claimFiscalAttempt('ord-1', TRIED_AT, RETRY_BEFORE),
      );
      const held = await run(orders.fiscalDue(RETRY_BEFORE));
      const recorded = await run(
        orders.recordFiscalDocument('ord-1', DOCUMENT),
      );
      const again = await run(
        orders.recordFiscalDocument('ord-1', { ...DOCUMENT, number: '43' }),
      );

      expect(unpaid).toEqual({ certify: [], void: [], credit: [] });
      expect(due).toEqual({ certify: ['ord-1'], void: [], credit: [] });
      expect(first).toMatchObject({ id: 'ord-1', status: 'paid' });
      expect(second).toBeUndefined();
      expect(held).toEqual({ certify: [], void: [], credit: [] });
      expect([recorded, again]).toEqual([true, false]);
      const order = await run(orders.get('ord-1'));
      expect(order).toMatchObject({
        fiscalDocumentType: 'FACT',
        fiscalAuthorization: 'AUTH-1',
        fiscalSeries: 'SER1',
        fiscalNumber: '42',
      });
      expect(order?.fiscalAttemptAt).toBeUndefined();
      expect(await run(orders.fiscalDue(LATER))).toEqual({
        certify: [],
        void: [],
        credit: [],
      });
      expect(
        await run(orders.claimFiscalAttempt('nope', TRIED_AT, RETRY_BEFORE)),
      ).toBeUndefined();
      expect(await run(orders.recordFiscalDocument('nope', DOCUMENT))).toBe(
        false,
      );
    });

    it('records a failure without moving the order, and lets a later pass retry', async () => {
      const { orders } = await placed();
      await run(orders.markPaid(paid, 'ord-1', PAID_AT));
      await run(orders.claimFiscalAttempt('ord-1', TRIED_AT, RETRY_BEFORE));

      const failed = await run(
        orders.recordFiscalFailure('ord-1', 'NIT inválido'),
      );
      const missing = await run(orders.recordFiscalFailure('nope', 'x'));

      expect([failed, missing]).toEqual([true, false]);
      expect(await run(orders.get('ord-1'))).toMatchObject({
        status: 'paid',
        fiscalFailure: 'NIT inválido',
      });
      expect(await run(orders.fiscalDue(RETRY_BEFORE))).toEqual({
        certify: [],
        void: [],
        credit: [],
      });
      expect(await run(orders.fiscalDue(LATER))).toEqual({
        certify: ['ord-1'],
        void: [],
        credit: [],
      });
      await run(orders.recordFiscalDocument('ord-1', DOCUMENT));
      expect((await run(orders.get('ord-1')))?.fiscalFailure).toBeUndefined();
    });

    it('voids only a cancelled order holding a document, once', async () => {
      const { orders } = await placed();
      await run(orders.markPaid(paid, 'ord-1', PAID_AT));
      const uncertified = await run(
        orders.recordFiscalVoid('ord-1', ANNULMENT),
      );
      await run(orders.recordFiscalDocument('ord-1', DOCUMENT));
      const notCancelled = await run(
        orders.recordFiscalVoid('ord-1', ANNULMENT),
      );
      await run(orders.claimCancellation('ord-1', undefined));
      await run(orders.settleCancellation('ord-1', undefined));
      const due = await run(orders.fiscalDue(RETRY_BEFORE));

      const voided = await run(orders.recordFiscalVoid('ord-1', ANNULMENT));
      const again = await run(orders.recordFiscalVoid('ord-1', ANNULMENT));

      expect([uncertified, notCancelled]).toEqual([false, false]);
      expect(due).toEqual({ certify: [], void: ['ord-1'], credit: [] });
      expect([voided, again]).toEqual([true, false]);
      expect(await run(orders.get('ord-1'))).toMatchObject({
        status: 'cancelled',
        fiscalAuthorization: 'AUTH-1',
        fiscalVoidAuthorization: 'VOID-1',
      });
      expect(await run(orders.fiscalDue(LATER))).toEqual({
        certify: [],
        void: [],
        credit: [],
      });
    });

    it('confirms, dispatches and fulfils an order, each move only from where it is legal', async () => {
      const { orders } = await placed();

      const early = await run(
        orders.move('ord-1', 'mark-dispatched', undefined),
      );
      const confirmed = await run(orders.move('ord-1', 'confirm', 'm-1'));
      const replayed = await run(orders.move('ord-1', 'confirm', 'm-1'));
      await run(orders.move('ord-1', 'mark-dispatched', undefined));
      const fulfilled = await run(
        orders.move('ord-1', 'close-fulfilled', undefined),
      );

      expect(early).toBeUndefined();
      // Confirmed straight from pending: a cash-on-delivery order takes no money.
      expect(confirmed?.status).toBe('confirmed');
      expect(replayed?.status).toBe('confirmed');
      expect(fulfilled?.status).toBe('fulfilled');
      // Each line keeps the name it was sold under through every move (#582).
      expect(fulfilled?.items.map(item => item.name)).toEqual([
        'Lámpara Aurora',
      ]);
      expect(
        await run(orders.move('nope', 'confirm', undefined)),
      ).toBeUndefined();
    });

    it('keeps the guide a shipped order left with, and stamps its dispatch and its delivery', async () => {
      const { orders } = await placed();
      await run(orders.move('ord-1', 'confirm', undefined));

      const shipped = await run(
        orders.move('ord-1', 'mark-dispatched', undefined, {
          courierName: 'Mensajería',
          trackingNumber: 'G-1',
          trackingUrl: 'https://track.example/G-1',
        }),
      );
      const fulfilled = await run(
        orders.move('ord-1', 'close-fulfilled', undefined, {
          courierName: 'Ignored',
          trackingNumber: 'X',
          trackingUrl: '',
        }),
      );

      expect(shipped).toMatchObject({
        status: 'dispatched',
        courierName: 'Mensajería',
        trackingNumber: 'G-1',
        trackingUrl: 'https://track.example/G-1',
      });
      expect(shipped?.dispatchedAt).toBeInstanceOf(Date);
      // Only the dispatch writes a guide.
      expect(fulfilled).toMatchObject({
        status: 'fulfilled',
        courierName: 'Mensajería',
        trackingNumber: 'G-1',
      });
      expect(fulfilled?.fulfilledAt).toBeInstanceOf(Date);
    });

    it('claims a paid or confirmed order once, replays the claiming command, and refuses another', async () => {
      const { orders } = await placed();
      const unpaid = await run(orders.claimCancellation('ord-1', 'k-0'));
      await run(orders.markPaid(paid, 'ord-1', PAID_AT));

      const claimed = await run(orders.claimCancellation('ord-1', 'k-1'));
      const replayed = await run(orders.claimCancellation('ord-1', 'k-1'));
      const other = await run(orders.claimCancellation('ord-1', 'k-2'));

      expect(unpaid).toEqual({ _tag: 'notClaimable' });
      expect(await run(orders.claimCancellation('nope', undefined))).toEqual({
        _tag: 'notClaimable',
      });
      expect(claimed).toMatchObject({
        _tag: 'claimed',
        order: { id: 'ord-1', status: 'cancelling' },
      });
      expect(replayed).toEqual({ _tag: 'replayed' });
      expect(other).toEqual({ _tag: 'notClaimable' });
    });

    it('releases a claim back to the status it was claimed from, once', async () => {
      const { orders } = await placed();
      await run(orders.move('ord-1', 'confirm', undefined));
      await run(orders.claimCancellation('ord-1', undefined));

      expect(await run(orders.releaseCancellation('ord-1'))).toBe(true);
      expect(await run(orders.releaseCancellation('ord-1'))).toBe(false);
      expect(await run(orders.get('ord-1'))).toMatchObject({
        status: 'confirmed',
      });
    });

    it('settles a claimed cancellation once, and nothing unclaimed', async () => {
      const { orders } = await placed();
      await run(orders.markPaid(paid, 'ord-1', PAID_AT));

      const unclaimed = await run(orders.settleCancellation('ord-1', 's-0'));
      await run(orders.claimCancellation('ord-1', undefined));
      const settled = await run(orders.settleCancellation('ord-1', 's-1'));
      const redelivered = await run(orders.settleCancellation('ord-1', 's-1'));
      const again = await run(orders.settleCancellation('ord-1', undefined));

      expect(unclaimed).toBeUndefined();
      expect(settled).toMatchObject({ id: 'ord-1', status: 'cancelled' });
      expect(redelivered).toBeUndefined();
      expect(again).toBeUndefined();
    });

    it('moves a link order to waiting once, stamping when it stops waiting', async () => {
      const { orders } = await placed();

      const waiting = await run(orders.awaitPayment('ord-1', DUE, 'w-1'));
      const replayed = await run(orders.awaitPayment('ord-1', DUE, 'w-1'));
      const again = await run(orders.awaitPayment('ord-1', DUE, undefined));

      expect(waiting).toMatchObject({ status: 'awaiting-payment' });
      expect(new Date(waiting?.paymentDueAt as Date).toISOString()).toBe(
        DUE.toISOString(),
      );
      expect(replayed?.status).toBe('awaiting-payment');
      expect(again).toBeUndefined();
      expect(
        await run(orders.awaitPayment('nope', DUE, undefined)),
      ).toBeUndefined();
    });

    it('confirms a waiting payment once, recording who and with what', async () => {
      const { orders } = await placed();
      const early = await run(orders.confirmPayment('ord-1', CONFIRMATION));
      await run(orders.awaitPayment('ord-1', DUE, undefined));

      const confirmed = await run(orders.confirmPayment('ord-1', CONFIRMATION));
      const twice = await run(orders.confirmPayment('ord-1', CONFIRMATION));

      expect(early).toBeUndefined();
      expect(confirmed).toMatchObject({
        status: 'paid',
        paymentReference: 'AUTH-123',
        paymentConfirmedBy: 'staff-1',
      });
      expect(new Date(confirmed?.paidAt as Date).toISOString()).toBe(
        CONFIRMATION.confirmedAt.toISOString(),
      );
      expect(twice).toBeUndefined();
    });

    it('proposes an adjustment on a waiting order, replaces one nobody answered, and holds the confirmation back', async () => {
      const { orders } = await placed();
      const early = await run(orders.proposeAdjustment('ord-1', PROPOSAL));
      await run(orders.awaitPayment('ord-1', DUE, undefined));

      const proposed = await run(orders.proposeAdjustment('ord-1', PROPOSAL));
      const replaced = await run(
        orders.proposeAdjustment('ord-1', { ...PROPOSAL, id: 'adj-2' }),
      );
      const held = await run(orders.confirmPayment('ord-1', CONFIRMATION));
      await run(
        orders.moveAdjustment('ord-1', {
          adjustmentId: 'adj-2',
          from: 'proposed',
          to: 'rejected',
          at: LATER,
        }),
      );
      const confirmed = await run(orders.confirmPayment('ord-1', CONFIRMATION));

      expect(early).toBeUndefined();
      expect(proposed).toMatchObject({
        adjustmentId: 'adj-1',
        adjustmentStatus: 'proposed',
        adjustmentTotal: 15,
        adjustmentProposedBy: 'staff-1',
      });
      expect(proposed?.adjustmentLines[0]).toMatchObject({
        itemIndex: 0,
        previousQuantity: 2,
        quantity: 3,
        lineTotal: 15,
      });
      expect(replaced?.adjustmentId).toBe('adj-2');
      expect(held).toBeUndefined();
      expect(confirmed?.status).toBe('paid');
    });

    it('moves an adjustment only from where it stands, and only the one named', async () => {
      const { orders } = await placed();
      await run(orders.awaitPayment('ord-1', DUE, undefined));
      await run(orders.proposeAdjustment('ord-1', PROPOSAL));
      const claim = {
        adjustmentId: 'adj-1',
        from: 'proposed',
        to: 'accepted',
        at: LATER,
      } as const;

      const claimed = await run(orders.moveAdjustment('ord-1', claim));
      const replayed = await run(orders.moveAdjustment('ord-1', claim));
      const other = await run(
        orders.moveAdjustment('ord-1', { ...claim, adjustmentId: 'adj-9' }),
      );
      const rejected = await run(
        orders.moveAdjustment('ord-1', { ...claim, to: 'rejected' }),
      );
      const replacing = await run(
        orders.proposeAdjustment('ord-1', { ...PROPOSAL, id: 'adj-2' }),
      );
      const failed = await run(
        orders.moveAdjustment('ord-1', {
          ...claim,
          from: 'accepted',
          to: 'failed',
        }),
      );

      expect(claimed?.adjustmentStatus).toBe('accepted');
      expect(new Date(claimed?.adjustmentDecidedAt as Date).toISOString()).toBe(
        LATER.toISOString(),
      );
      expect(replayed?.adjustmentStatus).toBe('accepted');
      expect(other).toBeUndefined();
      expect(rejected).toBeUndefined();
      expect(replacing).toBeUndefined();
      expect(failed?.adjustmentStatus).toBe('failed');
      expect(await run(orders.moveAdjustment('nope', claim))).toBeUndefined();
    });

    it('applies an accepted adjustment once, on the revision it was priced on, and restates the group', async () => {
      const { orders, groups } = await placed();
      await run(orders.awaitPayment('ord-1', DUE, undefined));
      await run(orders.proposeAdjustment('ord-1', PROPOSAL));
      const early = await run(orders.applyAdjustment('ord-1', APPLICATION));
      await run(
        orders.moveAdjustment('ord-1', {
          adjustmentId: 'adj-1',
          from: 'proposed',
          to: 'accepted',
          at: LATER,
        }),
      );
      const stale = await run(
        orders.applyAdjustment('ord-1', { ...APPLICATION, linesRevision: 4 }),
      );

      const applied = await run(orders.applyAdjustment('ord-1', APPLICATION));
      const replayed = await run(orders.applyAdjustment('ord-1', APPLICATION));
      const another = await run(
        orders.applyAdjustment('ord-1', { ...APPLICATION, adjustmentId: 'x' }),
      );
      const again = await run(orders.proposeAdjustment('ord-1', PROPOSAL));
      const group = await run(groups.get(GROUP));

      expect(early).toBeUndefined();
      expect(stale).toBeUndefined();
      expect(applied).toMatchObject({
        adjustmentStatus: 'applied',
        linesRevision: 1,
        netAmount: 13,
        taxAmount: 2,
        totalAmount: 15,
      });
      expect(applied?.items[0]).toMatchObject({
        quantity: 3,
        lineTotal: 15,
        taxableBase: 13,
        taxAmount: 2,
        taxRate: 1200,
      });
      expect(replayed?.linesRevision).toBe(1);
      expect(another).toBeUndefined();
      expect(again).toBeUndefined();
      expect(group?.totals[0]).toMatchObject({ amount: 55, currency: 'GTQ' });
    });

    it('expires a waiting order only once it is overdue, and then a confirmation loses', async () => {
      const { orders } = await placed();
      await run(orders.awaitPayment('ord-1', DUE, undefined));

      const early = await run(
        orders.endAwaitingPayment('ord-1', 'payment-expired', BEFORE_DUE),
      );
      const notYet = await run(orders.overduePayments(BEFORE_DUE));
      const overdue = await run(orders.overduePayments(AFTER_DUE));
      const expired = await run(
        orders.endAwaitingPayment('ord-1', 'payment-expired', AFTER_DUE),
      );
      const late = await run(orders.confirmPayment('ord-1', CONFIRMATION));

      expect(early).toBeUndefined();
      expect(notYet).toEqual([]);
      expect(overdue).toEqual(['ord-1']);
      expect(expired).toMatchObject({
        status: 'cancelled',
        cancelCause: 'payment-expired',
      });
      expect(late).toBeUndefined();
      expect(await run(orders.overduePayments(AFTER_DUE))).toEqual([]);
    });

    it('lets a buyer withdraw a waiting order before it is due', async () => {
      const { orders } = await placed();
      await run(orders.awaitPayment('ord-1', DUE, undefined));

      const withdrawn = await run(
        orders.endAwaitingPayment('ord-1', 'buyer', BEFORE_DUE),
      );

      expect(withdrawn).toMatchObject({
        status: 'cancelled',
        cancelCause: 'buyer',
      });
      expect(
        await run(orders.endAwaitingPayment('nope', 'buyer', BEFORE_DUE)),
      ).toBeUndefined();
      expect(
        await run(orders.confirmPayment('nope', CONFIRMATION)),
      ).toBeUndefined();
      expect(await run(orders.setPaymentLink('nope', LINK))).toBeUndefined();
    });

    it('sets a payment link on a waiting order, the last one winning', async () => {
      const { orders } = await placed();
      const early = await run(orders.setPaymentLink('ord-1', LINK));
      await run(orders.awaitPayment('ord-1', DUE, undefined));

      await run(orders.setPaymentLink('ord-1', LINK));
      const second = await run(
        orders.setPaymentLink('ord-1', {
          ...LINK,
          url: 'https://pay.example/b',
        }),
      );

      expect(early).toBeUndefined();
      expect(second).toMatchObject({
        paymentLinkUrl: 'https://pay.example/b',
        paymentLinkProviderKey: 'other',
        paymentLinkProviderName: 'Mi banco',
        paymentLinkSetBy: 'staff-1',
      });
    });

    it('appends a receipt to a waiting order, up to its count and never after', async () => {
      const { orders } = await placed();
      const evidence = (id: string) => anEvidence(id, `evidence/ord-1/${id}`);

      expect(
        await run(orders.appendEvidence('ord-1', evidence('e-0'), 2)),
      ).toBeUndefined();
      await run(orders.awaitPayment('ord-1', DUE, undefined));
      const first = await run(
        orders.appendEvidence('ord-1', evidence('e-1'), 2),
      );
      await run(orders.appendEvidence('ord-1', evidence('e-2'), 2));
      const third = await run(
        orders.appendEvidence('ord-1', evidence('e-3'), 2),
      );

      expect(first?.paymentEvidence).toHaveLength(1);
      expect(first?.paymentEvidence[0]).toMatchObject({
        id: 'e-1',
        objectKey: 'evidence/ord-1/e-1',
        contentType: 'image/png',
        byteSize: 4,
        sha256: 'ab',
        attachedBy: 'buyer',
      });
      expect(third).toBeUndefined();
      expect((await run(orders.get('ord-1')))?.paymentEvidence).toHaveLength(2);
      expect(
        await run(orders.appendEvidence('nope', evidence('e-4'), 2)),
      ).toBeUndefined();
    });

    it('forgets where a group’s receipts live, once, and says which keys went', async () => {
      const { orders } = await placed();
      await run(orders.awaitPayment('ord-1', DUE, undefined));
      await run(
        orders.appendEvidence(
          'ord-1',
          anEvidence('e-1', 'evidence/ord-1/e-1'),
          3,
        ),
      );

      expect(
        await run(
          orders.referencedEvidence(['evidence/ord-1/e-1', 'evidence/x']),
        ),
      ).toEqual(new Set(['evidence/ord-1/e-1']));
      expect(await run(orders.redactEvidence(GROUP, SWEPT_AT))).toEqual([
        'evidence/ord-1/e-1',
      ]);
      const [entry] = ((await run(orders.get('ord-1'))) as ProductOrder)
        .paymentEvidence;
      expect(entry?.objectKey).toBeUndefined();
      expect(new Date(entry?.redactedAt as Date).toISOString()).toBe(
        SWEPT_AT.toISOString(),
      );
      expect(entry).toMatchObject({ id: 'e-1', sha256: 'ab' });
      expect(await run(orders.redactEvidence(GROUP, SWEPT_AT))).toEqual([]);
      expect(
        await run(orders.referencedEvidence(['evidence/ord-1/e-1'])),
      ).toEqual(new Set());
    });

    describe('returns', () => {
      /** An order of two units at 10 each, handed over. */
      const fulfilled = async () => {
        const stores = await make();
        await run(stores.groups.open(aGroup(), undefined));
        const item = Object.assign(
          new OrderItem('o-1', 'Lámpara Aurora', 2, 10, 'GTQ'),
          { lineTotal: 21, taxableBase: 19, taxAmount: 2, saleUnit: 'UN' },
        );
        await run(
          stores.orders.place(
            Object.assign(anOrder('ord-1'), { items: [item], currency: 'GTQ' }),
            undefined,
          ),
        );
        await run(stores.orders.move('ord-1', 'confirm', undefined));
        await run(stores.orders.move('ord-1', 'mark-dispatched', undefined));
        await run(stores.orders.move('ord-1', 'close-fulfilled', undefined));
        const order = (await run(stores.orders.get('ord-1'))) as ProductOrder;
        return { ...stores, order };
      };

      it('claims a return once, holding its quantity, and refuses one priced against a moved line', async () => {
        const { orders, order } = await fulfilled();

        const claimed = await run(
          orders.claimReturn(aReturn(order, 'ret-1', 1), 'c-1'),
        );
        const replayed = await run(
          orders.claimReturn(aReturn(order, 'ret-1', 1), 'c-2'),
        );
        // The same command again, under an id a retry drew afresh.
        const redelivered = await run(
          orders.claimReturn(aReturn(order, 'ret-9', 1), 'c-1'),
        );
        // Priced against the order as it was before ret-1: stale now.
        const stale = await run(
          orders.claimReturn(aReturn(order, 'ret-2', 1), undefined),
        );
        const held = (await run(orders.get('ord-1'))) as ProductOrder;

        expect(claimed).toMatchObject({
          _tag: 'claimed',
          productReturn: { id: 'ret-1', status: 'pending', amount: 0 },
        });
        expect(replayed._tag).toBe('replayed');
        expect(redelivered).toMatchObject({
          _tag: 'replayed',
          productReturn: { id: 'ret-1' },
        });
        expect(stale).toEqual({ _tag: 'stale' });
        expect(held.items[0]).toMatchObject({ returningQuantity: 1 });
        expect(held.status).toBe('fulfilled');
        expect(
          await run(orders.claimReturn(aReturn(held, 'ret-3', 2), undefined)),
        ).toEqual({ _tag: 'stale' });
        expect(
          await run(
            orders.claimReturn(
              Object.assign(aReturn(held, 'ret-4', 1), { orderId: 'nope' }),
              undefined,
            ),
          ),
        ).toEqual({ _tag: 'notFound' });
      });

      it('refuses a return on an order not handed over', async () => {
        const stores = await placed();
        const order = (await run(stores.orders.get('ord-1'))) as ProductOrder;

        expect(
          await run(
            stores.orders.claimReturn(aReturn(order, 'ret-1', 1), undefined),
          ),
        ).toEqual({ _tag: 'notReturnable', standing: 'pending' });
      });

      it('releases a claim once, giving its quantity back', async () => {
        const { orders, order } = await fulfilled();
        await run(orders.claimReturn(aReturn(order, 'ret-1', 2), undefined));

        const released = await run(orders.releaseReturn('ret-1'));
        const again = await run(orders.releaseReturn('ret-1'));
        const back = (await run(orders.get('ord-1'))) as ProductOrder;

        expect([released, again]).toEqual([true, false]);
        expect((back.items[0] as OrderItem).returningQuantity).toBe(0);
        expect(await run(orders.getReturn('ret-1'))).toMatchObject({
          status: 'released',
        });
        expect(await run(orders.releaseReturn('nope'))).toBe(false);
        expect(
          await run(orders.settleReturn('ret-1', undefined)),
        ).toBeUndefined();
      });

      it('settles a return into the order, and the last one returns it whole', async () => {
        const { orders, order } = await fulfilled();
        const first = aReturn(order, 'ret-1', 1);
        first.amount = first.lines.reduce((sum, line) => sum + line.amount, 0);
        await run(orders.claimReturn(first, undefined));

        const settled = await run(orders.settleReturn('ret-1', 's-1'));
        const again = await run(orders.settleReturn('ret-1', 's-2'));
        const partly = (await run(orders.get('ord-1'))) as ProductOrder;
        const second = aReturn(partly, 'ret-2', 1);
        second.amount = second.lines.reduce(
          (sum, line) => sum + line.amount,
          0,
        );
        await run(orders.claimReturn(second, undefined));
        await run(orders.settleReturn('ret-2', undefined));
        const whole = (await run(orders.get('ord-1'))) as ProductOrder;

        expect(settled).toMatchObject({ id: 'ret-1', status: 'settled' });
        expect(settled?.settledAt).toBeInstanceOf(Date);
        expect(again).toMatchObject({ id: 'ret-1', status: 'settled' });
        expect(partly).toMatchObject({
          status: 'partially-returned',
          returnedAmount: 10,
        });
        expect(partly.items[0]).toMatchObject({
          returnedQuantity: 1,
          returningQuantity: 0,
        });
        // The two shares telescope to the line: 10 + 11 = 21.
        expect(whole).toMatchObject({ status: 'returned', returnedAmount: 21 });
        expect(
          await run(orders.claimReturn(aReturn(whole, 'ret-3', 1), undefined)),
        ).toEqual({ _tag: 'notReturnable', standing: 'returned' });
        expect(
          await run(orders.settleReturn('nope', undefined)),
        ).toBeUndefined();
        expect(await run(orders.getReturn('nope'))).toBeUndefined();
      });

      it('lists a settled return for its credit note, lets one attempt take it, and records the note once', async () => {
        const { orders, order } = await fulfilled();
        await run(orders.claimReturn(aReturn(order, 'ret-1', 1), undefined));
        const pending = await run(orders.fiscalDue(RETRY_BEFORE));
        const early = await run(
          orders.claimReturnFiscalAttempt('ret-1', TRIED_AT, RETRY_BEFORE),
        );
        await run(orders.settleReturn('ret-1', undefined));
        const due = await run(orders.fiscalDue(RETRY_BEFORE));

        const first = await run(
          orders.claimReturnFiscalAttempt('ret-1', TRIED_AT, RETRY_BEFORE),
        );
        const second = await run(
          orders.claimReturnFiscalAttempt('ret-1', TRIED_AT, RETRY_BEFORE),
        );
        const held = await run(orders.fiscalDue(RETRY_BEFORE));
        const failed = await run(
          orders.recordReturnFiscalFailure('ret-1', 'rechazado'),
        );
        const recorded = await run(
          orders.recordCreditNote('ret-1', CREDIT_NOTE),
        );
        const twice = await run(orders.recordCreditNote('ret-1', CREDIT_NOTE));

        expect(pending.credit).toEqual([]);
        expect(early).toBeUndefined();
        expect(due.credit).toEqual(['ret-1']);
        expect(first).toMatchObject({ id: 'ret-1', status: 'settled' });
        expect(second).toBeUndefined();
        expect(held.credit).toEqual([]);
        expect([failed, recorded, twice]).toEqual([true, true, false]);
        const noted = await run(orders.getReturn('ret-1'));
        expect(noted).toMatchObject({
          fiscalDocumentType: 'NCRE',
          fiscalAuthorization: 'NC-1',
          fiscalSeries: 'SER1',
          fiscalNumber: '42',
        });
        expect(noted?.fiscalFailure).toBeUndefined();
        expect(noted?.fiscalAttemptAt).toBeUndefined();
        expect((await run(orders.fiscalDue(LATER))).credit).toEqual([]);
        expect(
          await run(orders.claimReturnFiscalAttempt('ret-1', LATER, LATER)),
        ).toBeUndefined();
        expect(await run(orders.recordReturnFiscalFailure('nope', 'x'))).toBe(
          false,
        );
        expect(await run(orders.recordCreditNote('nope', CREDIT_NOTE))).toBe(
          false,
        );
      });
    });
  });
};
