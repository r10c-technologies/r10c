import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buyerOrdersOf,
  buyerStatementOf,
  postAsBuyer,
  readBuyerOrders,
  readBuyerStatement,
} from './account-reads';

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown) =>
  vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );

describe('the buyer’s checkouts', () => {
  it('keeps each group’s number, date and totals, and drops what is not one', () => {
    expect(
      buyerOrdersOf({
        data: {
          items: [
            {
              id: 'g-1',
              number: 'N-1',
              placedAt: '2026-12-01T10:00:00Z',
              totals: [{ amount: 500, currency: 'GTQ' }, null],
            },
            { id: 'g-2' },
            { number: 'no id' },
            'nope',
          ],
        },
      }),
    ).toEqual([
      {
        id: 'g-1',
        number: 'N-1',
        placedAt: '2026-12-01T10:00:00Z',
        totals: [{ amount: 500, currency: 'GTQ' }],
      },
      { id: 'g-2', number: '', totals: [] },
    ]);
    expect(buyerOrdersOf({ data: {} })).toEqual([]);
    expect(buyerOrdersOf(null)).toEqual([]);
  });

  it('reads them newest first on the buyer’s own token', async () => {
    const fetched = answer(200, { data: { items: [{ id: 'g-1' }] } });
    vi.stubGlobal('fetch', fetched);

    expect(await readBuyerOrders('tok')).toEqual([
      { id: 'g-1', number: '', totals: [] },
    ]);
    const [url, init] = fetched.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'http://localhost:3105/api/checkout-group?sort=-placedAt&pageSize=20',
    );
    expect(JSON.stringify(init.headers)).toContain('Bearer tok');
  });

  it('says it could not read them, rather than that there are none', async () => {
    vi.stubGlobal('fetch', answer(503, {}));
    expect(await readBuyerOrders('tok')).toBeUndefined();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('down'))),
    );
    expect(await readBuyerOrders('tok')).toBeUndefined();
  });
});

describe('the buyer’s statement', () => {
  it('reads the account and its movements, defaulting what is missing', async () => {
    vi.stubGlobal(
      'fetch',
      answer(200, {
        balance: 100,
        creditLimit: 5_000,
        available: 4_900,
        currency: 'GTQ',
        overdue: 0,
        termDays: 30,
        movements: [
          {
            id: 'm-1',
            kind: 'charge',
            amount: 100,
            currency: 'GTQ',
            orderNumber: 'N-1',
            recordedAt: '2026-12-01T10:00:00Z',
          },
          { kind: 'payment' },
          7,
        ],
      }),
    );

    expect(await readBuyerStatement('tok', 'v 1')).toEqual({
      balance: 100,
      creditLimit: 5_000,
      available: 4_900,
      currency: 'GTQ',
      overdue: 0,
      termDays: 30,
      movements: [
        {
          id: 'm-1',
          kind: 'charge',
          amount: 100,
          currency: 'GTQ',
          orderNumber: 'N-1',
          recordedAt: '2026-12-01T10:00:00Z',
        },
        { id: '', kind: 'payment', amount: 0, currency: '', recordedAt: '' },
      ],
    });
    expect(buyerStatementOf({ balance: 0 })).toMatchObject({
      currency: '',
      movements: [],
    });
  });

  it('is nothing when the vendor’s answer is not a statement', async () => {
    vi.stubGlobal('fetch', answer(403, {}));
    expect(await readBuyerStatement('tok', 'v-1')).toBeUndefined();
    expect(buyerStatementOf({ balance: 'x' })).toBeUndefined();
  });
});

describe('posting as the buyer', () => {
  it('sends the key when there is one, and says whether it was taken', async () => {
    const fetched = answer(200, {});
    vi.stubGlobal('fetch', fetched);
    expect(
      await postAsBuyer('tok', '/buyer-link/redeem', { a: 1 }, 'k-1'),
    ).toBe(true);
    expect(fetched).toHaveBeenCalledWith(
      'http://localhost:3109/api/buyer-link/redeem',
      expect.objectContaining({
        method: 'POST',
        body: '{"a":1}',
        headers: expect.objectContaining({ 'idempotency-key': 'k-1' }),
      }),
    );

    vi.stubGlobal('fetch', answer(409, {}));
    expect(await postAsBuyer('tok', '/buyer-link/v-1/unlink', {})).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('down'))),
    );
    expect(await postAsBuyer('tok', '/x', {})).toBe(false);
  });
});
