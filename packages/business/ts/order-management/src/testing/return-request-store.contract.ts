import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { ReturnRequest, ReturnRequestLine } from '../entities/return-request';
import type { ReturnRequestStore } from '../ports/return-request-store';

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

/** A request as plain data: entity getters read private fields. */
const plain = (request: ReturnRequest | undefined) =>
  request && {
    id: request.id,
    status: request.status,
    version: request.version,
    reason: request.reason,
    note: request.note,
    mode: request.mode,
    returnId: request.returnId,
    declineReason: request.declineReason,
    decidedAt: request.decidedAt?.toISOString(),
    lines: request.lines.map(line => ({
      itemIndex: line.itemIndex,
      name: line.name,
      quantity: line.quantity,
    })),
  };

/** A request on `orderId`, asked at `at`. */
export const aReturnRequest = (
  id: string,
  orderId = 'ord-1',
  at = new Date('2026-11-20T10:00:00.000Z'),
) =>
  Object.assign(new ReturnRequest(), {
    id,
    orderId,
    orderNumber: `R-${orderId}`,
    vendorId: 'v-1',
    groupId: 'grp-1',
    lines: [
      Object.assign(new ReturnRequestLine(), {
        itemIndex: 0,
        name: 'Lámpara',
        quantity: 1,
      }),
    ],
    reason: 'damaged' as const,
    note: 'llegó rayado',
    requestedAt: at,
  });

/**
 * What every {@link ReturnRequestStore} must guarantee, observed through the
 * port alone (ADR 0063, ADR 0090 §1): one open request per order, a move only
 * out of `requested`, and a reopened acceptance open again.
 */
export const describeReturnRequestStoreContract = (
  name: string,
  make: () => ReturnRequestStore | Promise<ReturnRequestStore>,
) => {
  describe(`${name} honours the ReturnRequestStore contract`, () => {
    it('opens one request per order, and another once it is decided', async () => {
      const store = await make();

      const first = await run(store.open(aReturnRequest('rq-1')));
      const second = await run(store.open(aReturnRequest('rq-2')));
      const other = await run(store.open(aReturnRequest('rq-3', 'ord-2')));
      await run(
        store.decide('rq-1', {
          status: 'declined',
          at: new Date('2026-11-21T10:00:00.000Z'),
          declineReason: 'used',
        }),
      );
      const after = await run(store.open(aReturnRequest('rq-4')));

      expect(first._tag).toBe('opened');
      expect(
        plain((first as { request: ReturnRequest }).request),
      ).toMatchObject({ id: 'rq-1', status: 'requested', version: 1 });
      expect(second).toEqual({ _tag: 'alreadyOpen' });
      expect(other._tag).toBe('opened');
      expect(after._tag).toBe('opened');
      expect(plain(await run(store.get('rq-1')))).toMatchObject({
        status: 'declined',
        declineReason: 'used',
        note: 'llegó rayado',
        reason: 'damaged',
        lines: [{ itemIndex: 0, quantity: 1 }],
      });
      expect(await run(store.get('rq-9'))).toBeUndefined();
    });

    it('lapses the accepted request a released return answered, once', async () => {
      const store = await make();
      await run(store.open(aReturnRequest('rq-l')));
      const at = new Date('2026-11-21T10:00:00.000Z');
      await run(
        store.decide('rq-l', {
          status: 'accepted',
          at,
          mode: 'pickup',
          returnId: 'ret-l',
        }),
      );
      const later = new Date('2026-12-05T10:00:00.000Z');

      const lapsed = await run(store.lapse('ret-l', later));
      const again = await run(store.lapse('ret-l', later));
      const unknown = await run(store.lapse('ret-x', later));

      expect([lapsed, again, unknown]).toEqual([true, false, false]);
      expect(plain(await run(store.get('rq-l')))).toMatchObject({
        status: 'lapsed',
        returnId: 'ret-l',
        version: 3,
        decidedAt: later.toISOString(),
      });
    });

    it('moves a request out of requested once, and reopens an acceptance', async () => {
      const store = await make();
      await run(store.open(aReturnRequest('rq-1')));
      const at = new Date('2026-11-21T10:00:00.000Z');

      const accepted = await run(
        store.decide('rq-1', {
          status: 'accepted',
          at,
          mode: 'pickup',
          returnId: 'ret-1',
        }),
      );
      const again = await run(store.decide('rq-1', { status: 'declined', at }));
      const reopened = await run(store.reopen('rq-1'));
      const notAccepted = await run(store.reopen('rq-1'));
      const missing = await run(
        store.decide('rq-9', { status: 'withdrawn', at }),
      );

      expect(plain(accepted)).toMatchObject({
        status: 'accepted',
        mode: 'pickup',
        returnId: 'ret-1',
        version: 2,
        decidedAt: at.toISOString(),
      });
      expect(again).toBeUndefined();
      expect([reopened, notAccepted]).toEqual([true, false]);
      expect(await run(store.reopen('rq-9'))).toBe(false);
      expect(missing).toBeUndefined();
      expect(plain(await run(store.get('rq-1')))).toMatchObject({
        status: 'requested',
        version: 3,
        mode: undefined,
        returnId: undefined,
        decidedAt: undefined,
      });
    });

    it('lists the requests on some orders, newest first', async () => {
      const store = await make();
      await run(
        store.open(
          aReturnRequest('rq-1', 'ord-1', new Date('2026-11-20T10:00:00Z')),
        ),
      );
      await run(store.decide('rq-1', { status: 'withdrawn', at: new Date() }));
      await run(
        store.open(
          aReturnRequest('rq-2', 'ord-1', new Date('2026-11-22T10:00:00Z')),
        ),
      );
      await run(
        store.open(
          aReturnRequest('rq-3', 'ord-2', new Date('2026-11-21T10:00:00Z')),
        ),
      );
      await run(store.open(aReturnRequest('rq-4', 'ord-3')));

      const listed = await run(store.forOrders(['ord-1', 'ord-2']));

      expect(listed.map(request => request.id)).toEqual([
        'rq-2',
        'rq-3',
        'rq-1',
      ]);
      expect(await run(store.forOrders([]))).toEqual([]);
    });
  });
};
