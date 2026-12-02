import { Unavailable } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { CheckoutGroup } from '../../entities/checkout-group/index.js';
import { ProductOrder } from '../../entities/product-order/index.js';
import { ProductReturn } from '../../entities/product-return/index.js';
import {
  type CertifierAnswer,
  type FiscalCertifier,
  FiscalCertifierTag,
} from '../../ports/fiscal-certifier.js';
import {
  type ProductOrderStore,
  ProductOrderStoreTag,
} from '../../ports/product-order-store.js';
import { makeInMemoryOrderStores } from '../../testing/in-memory-product-order-store.js';
import type {
  FiscalDocument,
  FiscalVoid,
} from '../../values/fiscal-document.js';
import { OrderItem } from '../../values/order-item.js';
import { returnLineOf } from '../../values/return-share.js';
import {
  CERTIFIER_UNAVAILABLE,
  certifyFiscalDocuments,
  VOID_REASON,
} from './fiscal-certification.js';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const BACKOFF = 60_000;

const DOCUMENT: FiscalDocument = {
  type: 'FACT',
  authorization: 'AUTH-1',
  series: 'SER1',
  number: '1',
  certifiedAt: NOW,
};

type Answer<A> = CertifierAnswer<A> | 'unavailable';

/** A certifier that answers what it is told and remembers what it was asked. */
const certifier = (
  certify: Answer<FiscalDocument>,
  annul: Answer<FiscalVoid> = {
    _tag: 'done',
    value: { authorization: 'VOID-1', voidedAt: NOW },
  },
  credit: Answer<FiscalDocument> = {
    _tag: 'done',
    value: { ...DOCUMENT, type: 'NCRE', authorization: 'NC-1' },
  },
) => {
  const asked: string[] = [];
  const reply = <A>(answer: Answer<A>) =>
    answer === 'unavailable'
      ? Effect.fail(new Unavailable({ dependency: 'certifier' }))
      : Effect.succeed(answer);
  const port: FiscalCertifier = {
    certify: order => {
      asked.push(`certify:${String(order.id)}`);
      return reply(certify);
    },
    void: (order, reason) => {
      asked.push(`void:${String(order.id)}:${reason}`);
      return reply(annul);
    },
    creditNote: (order, productReturn) => {
      asked.push(`credit:${String(order.id)}:${String(productReturn.id)}`);
      return reply(credit);
    },
  };
  return { port, asked };
};

const world = async () => {
  const stores = makeInMemoryOrderStores();
  await Effect.runPromise(
    stores.groups.open(
      Object.assign(new CheckoutGroup(), { id: 'g' }),
      undefined,
    ),
  );
  for (const id of ['o-1', 'o-2']) {
    await Effect.runPromise(
      stores.orders.place(
        Object.assign(new ProductOrder('b'), {
          id,
          vendorId: 'v',
          groupId: 'g',
          items: [new OrderItem('x', 'Tornillo', 1, 10, 'GTQ')],
        }),
        undefined,
      ),
    );
  }
  await Effect.runPromise(
    stores.orders.markPaid(
      { consumer: 'c', eventId: 'e' },
      'o-1',
      NOW.toISOString(),
    ),
  );
  return stores.orders;
};

const pass = (orders: ProductOrderStore, port: FiscalCertifier, now = NOW) =>
  Effect.runPromise(
    certifyFiscalDocuments(now, BACKOFF).pipe(
      Effect.provideService(ProductOrderStoreTag, orders),
      Effect.provideService(FiscalCertifierTag, port),
    ),
  );

describe('certifyFiscalDocuments', () => {
  it('certifies a paid order once, and leaves an unpaid one alone', async () => {
    const orders = await world();
    const { port, asked } = certifier({ _tag: 'done', value: DOCUMENT });

    const first = await pass(orders, port);
    const second = await pass(orders, port);

    expect(first).toEqual({ certified: 1, voided: 0, credited: 0, failed: 0 });
    expect(second).toEqual({ certified: 0, voided: 0, credited: 0, failed: 0 });
    expect(asked).toEqual(['certify:o-1']);
    expect(await Effect.runPromise(orders.get('o-1'))).toMatchObject({
      status: 'paid',
      fiscalAuthorization: 'AUTH-1',
    });
  });

  it.each([
    ['a refusal', { _tag: 'rejected', reason: 'NIT inválido' } as const],
    ['no answer', 'unavailable' as const],
  ])(
    'records %s without touching the payment, and retries after the backoff',
    async (_, answer) => {
      const orders = await world();

      const failed = await pass(orders, certifier(answer).port);
      const tooSoon = await pass(orders, certifier(answer).port);
      const later = await pass(
        orders,
        certifier({ _tag: 'done', value: DOCUMENT }).port,
        new Date(NOW.getTime() + BACKOFF + 1),
      );

      expect(failed).toEqual({
        certified: 0,
        voided: 0,
        credited: 0,
        failed: 1,
      });
      expect(tooSoon).toEqual({
        certified: 0,
        voided: 0,
        credited: 0,
        failed: 0,
      });
      expect(later).toEqual({
        certified: 1,
        voided: 0,
        credited: 0,
        failed: 0,
      });
    },
  );

  it.each([
    [
      'a refusal',
      { _tag: 'rejected', reason: 'NIT inválido' } as const,
      'NIT inválido',
    ],
    ['no answer', 'unavailable' as const, CERTIFIER_UNAVAILABLE],
  ])('keeps %s on the order while it stands', async (_, answer, reason) => {
    const orders = await world();
    await pass(orders, certifier(answer).port);
    expect(await Effect.runPromise(orders.get('o-1'))).toMatchObject({
      status: 'paid',
      fiscalFailure: reason,
    });
  });

  it('voids the document of an order cancelled after it was certified', async () => {
    const orders = await world();
    await pass(orders, certifier({ _tag: 'done', value: DOCUMENT }).port);
    await Effect.runPromise(orders.claimCancellation('o-1', undefined));
    await Effect.runPromise(orders.settleCancellation('o-1', undefined));
    const { port, asked } = certifier({ _tag: 'done', value: DOCUMENT });

    const voided = await pass(orders, port);
    const refused = await pass(
      orders,
      certifier(
        { _tag: 'done', value: DOCUMENT },
        { _tag: 'rejected', reason: 'x' },
      ).port,
    );

    expect(voided).toEqual({ certified: 0, voided: 1, credited: 0, failed: 0 });
    expect(refused).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 0,
    });
    expect(asked).toEqual([`void:o-1:${VOID_REASON}`]);
  });

  it('counts a refused annulment as a failure', async () => {
    const orders = await world();
    await pass(orders, certifier({ _tag: 'done', value: DOCUMENT }).port);
    await Effect.runPromise(orders.claimCancellation('o-1', undefined));
    await Effect.runPromise(orders.settleCancellation('o-1', undefined));

    const refused = await pass(
      orders,
      certifier(
        { _tag: 'done', value: DOCUMENT },
        { _tag: 'rejected', reason: 'fuera de plazo' },
      ).port,
    );

    expect(refused).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 1,
    });
  });

  it('skips an order another pass recorded while the certifier answered', async () => {
    const orders = await world();
    const racing: ProductOrderStore = {
      ...orders,
      recordFiscalDocument: () => Effect.succeed(false),
    };
    expect(
      await pass(racing, certifier({ _tag: 'done', value: DOCUMENT }).port),
    ).toEqual({ certified: 0, voided: 0, credited: 0, failed: 0 });
  });

  it('skips an order another pass already holds', async () => {
    const orders = await world();
    const held: ProductOrderStore = {
      ...orders,
      claimFiscalAttempt: () => Effect.succeed(undefined),
    };
    const { port, asked } = certifier({ _tag: 'done', value: DOCUMENT });
    expect(await pass(held, port)).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 0,
    });
    expect(asked).toEqual([]);
  });
});

describe('the credit notes of returns', () => {
  /** A certified, fulfilled order with one settled return of one unit. */
  const returned = async (certified = true) => {
    const orders = await world();
    if (certified)
      await pass(orders, certifier({ _tag: 'done', value: DOCUMENT }).port);
    for (const move of [
      'confirm',
      'mark-dispatched',
      'close-fulfilled',
    ] as const)
      await Effect.runPromise(orders.move('o-1', move, undefined));
    const order = (await Effect.runPromise(orders.get('o-1'))) as ProductOrder;
    await Effect.runPromise(
      orders.claimReturn(
        Object.assign(new ProductReturn(), {
          id: 'ret-1',
          orderId: 'o-1',
          lines: [returnLineOf(order.items[0] as OrderItem, 0, 1)],
          amount: 10,
          currency: 'GTQ',
        }),
        undefined,
      ),
    );
    await Effect.runPromise(orders.settleReturn('ret-1', undefined));
    return orders;
  };

  it('issues the credit note of a settled return once, against its certified sale', async () => {
    const orders = await returned();
    const { port, asked } = certifier({ _tag: 'done', value: DOCUMENT });

    const first = await pass(orders, port);
    const second = await pass(orders, port);

    expect(first).toEqual({ certified: 0, voided: 0, credited: 1, failed: 0 });
    expect(second).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 0,
    });
    expect(asked).toEqual(['credit:o-1:ret-1']);
    expect(await Effect.runPromise(orders.getReturn('ret-1'))).toMatchObject({
      fiscalDocumentType: 'NCRE',
      fiscalAuthorization: 'NC-1',
    });
  });

  it('waits for the sale to be certified before crediting its return', async () => {
    const orders = await returned(false);
    const refusing = certifier({ _tag: 'rejected', reason: 'caído' });

    const blocked = await pass(orders, refusing.port);

    expect(blocked).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 1,
    });
    expect(refusing.asked).toEqual(['certify:o-1']);
  });

  it.each([
    ['a refusal', { _tag: 'rejected', reason: 'NCRE rechazada' } as const],
    ['no answer', 'unavailable' as const],
  ])('records %s on the return, and leaves it settled', async (_, answer) => {
    const orders = await returned();

    const failed = await pass(
      orders,
      certifier({ _tag: 'done', value: DOCUMENT }, undefined, answer).port,
    );

    expect(failed).toEqual({ certified: 0, voided: 0, credited: 0, failed: 1 });
    expect(await Effect.runPromise(orders.getReturn('ret-1'))).toMatchObject({
      status: 'settled',
      fiscalFailure:
        answer === 'unavailable' ? CERTIFIER_UNAVAILABLE : 'NCRE rechazada',
    });
  });

  it('skips a return another pass holds, or one whose note landed meanwhile', async () => {
    const orders = await returned();
    const held: ProductOrderStore = {
      ...orders,
      claimReturnFiscalAttempt: () => Effect.succeed(undefined),
    };
    const raced: ProductOrderStore = {
      ...orders,
      recordCreditNote: () => Effect.succeed(false),
    };
    const port = certifier({ _tag: 'done', value: DOCUMENT }).port;

    expect(await pass(held, port)).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 0,
    });
    expect(await pass(raced, port)).toEqual({
      certified: 0,
      voided: 0,
      credited: 0,
      failed: 0,
    });
    expect(
      await pass(
        {
          ...orders,
          fiscalDue: () =>
            Effect.succeed({ certify: [], void: [], credit: ['ret-1'] }),
          getReturn: () => Effect.succeed(undefined),
        },
        port,
      ),
    ).toMatchObject({ credited: 0 });
    expect(
      await pass(
        {
          ...orders,
          fiscalDue: () =>
            Effect.succeed({ certify: [], void: [], credit: ['ret-1'] }),
          get: () => Effect.succeed(undefined),
        },
        port,
      ),
    ).toMatchObject({ credited: 0 });
  });
});
