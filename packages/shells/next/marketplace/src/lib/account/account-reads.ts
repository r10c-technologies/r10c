import { bearerHeader } from '@entifix/next-shell/server';

import { orderServiceUrl, salesServiceUrl } from '../cart/checkout-config';
import { requestFetch } from '../request-fetch';

/** One checkout the buyer placed, as Mi cuenta lists it (ADR 0093 §5). */
export interface BuyerOrder {
  readonly id: string;
  readonly number: string;
  readonly placedAt?: string;
  readonly totals: ReadonlyArray<{
    readonly amount: number;
    readonly currency: string;
  }>;
}

/** One movement on the buyer's account with a vendor. */
export interface StatementMovement {
  readonly id: string;
  readonly kind: string;
  readonly amount: number;
  readonly currency: string;
  readonly orderNumber?: string;
  readonly recordedAt: string;
}

/** The buyer's statement with one vendor, as that vendor would print it. */
export interface BuyerStatement {
  readonly balance: number;
  readonly creditLimit: number;
  readonly available: number;
  readonly currency: string;
  readonly overdue: number;
  readonly termDays: number;
  readonly movements: readonly StatementMovement[];
}

type Row = Readonly<Record<string, unknown>>;

const rowOf = (value: unknown): Row | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Row)
    : undefined;

const numberOf = (value: unknown) => (typeof value === 'number' ? value : 0);
const stringOf = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * The buyer's checkouts from a list answer: order-service narrows the read to
 * the caller's own party, so nothing here filters (ADR 0053).
 */
export const buyerOrdersOf = (payload: unknown): readonly BuyerOrder[] => {
  const items = rowOf(rowOf(payload)?.['data'])?.['items'];
  if (!Array.isArray(items)) return [];
  return items.flatMap(item => {
    const row = rowOf(item);
    if (row === undefined || typeof row['id'] !== 'string') return [];
    const totals = Array.isArray(row['totals']) ? row['totals'] : [];
    return [
      {
        id: row['id'],
        number: stringOf(row['number']),
        ...(typeof row['placedAt'] === 'string'
          ? { placedAt: row['placedAt'] }
          : {}),
        totals: totals.flatMap(total => {
          const money = rowOf(total);
          return money === undefined
            ? []
            : [
                {
                  amount: numberOf(money['amount']),
                  currency: stringOf(money['currency']),
                },
              ];
        }),
      },
    ];
  });
};

/** A statement from sales-service's answer, or `undefined` for anything else. */
export const buyerStatementOf = (
  payload: unknown,
): BuyerStatement | undefined => {
  // A custom route's answer is its body, unwrapped (ADR 0071).
  const data = rowOf(payload);
  if (data === undefined || typeof data['balance'] !== 'number')
    return undefined;
  const movements = Array.isArray(data['movements']) ? data['movements'] : [];
  return {
    balance: data['balance'],
    creditLimit: numberOf(data['creditLimit']),
    available: numberOf(data['available']),
    currency: stringOf(data['currency']),
    overdue: numberOf(data['overdue']),
    termDays: numberOf(data['termDays']),
    movements: movements.flatMap(movement => {
      const row = rowOf(movement);
      return row === undefined
        ? []
        : [
            {
              id: stringOf(row['id']),
              kind: stringOf(row['kind']),
              amount: numberOf(row['amount']),
              currency: stringOf(row['currency']),
              ...(typeof row['orderNumber'] === 'string'
                ? { orderNumber: row['orderNumber'] }
                : {}),
              recordedAt: stringOf(row['recordedAt']),
            },
          ];
    }),
  };
};

const readJson = (url: string, token: string, init: RequestInit = {}) =>
  requestFetch(url, {
    ...init,
    headers: { ...bearerHeader(token), ...init.headers },
  })
    .then(async response =>
      response.ok ? ((await response.json()) as unknown) : undefined,
    )
    .catch(() => undefined);

/** What order-service answered Mi cuenta asking to open a receipt (#826). */
export type ReceiptOpening =
  | { readonly kind: 'token'; readonly token: string }
  | { readonly kind: 'closed' }
  | { readonly kind: 'failed' };

/**
 * The opening from the verb's answer: its token, a receipt whose window is
 * over said as such, and anything else — not theirs, unreachable — a failure.
 */
export const receiptOpeningOf = (
  ok: boolean,
  payload: unknown,
): ReceiptOpening => {
  const row = rowOf(payload);
  if (ok) {
    const token = stringOf(row?.['token']);
    return token === '' ? { kind: 'failed' } : { kind: 'token', token };
  }
  return row?.['code'] === 'receiptClosed'
    ? { kind: 'closed' }
    : { kind: 'failed' };
};

/**
 * Ask order-service for a one-time access token to one of the buyer's
 * receipts, on their own session. The token goes straight to the redemption;
 * it is never logged.
 */
export const openReceiptToken = (
  token: string,
  groupId: string,
): Promise<ReceiptOpening> =>
  requestFetch(
    `${orderServiceUrl()}/checkout-group/${encodeURIComponent(groupId)}/open-receipt`,
    {
      method: 'POST',
      headers: { ...bearerHeader(token), 'content-type': 'application/json' },
      body: '{}',
    },
  )
    .then(async response =>
      receiptOpeningOf(
        response.ok,
        await response.json().catch(() => undefined),
      ),
    )
    .catch((): ReceiptOpening => ({ kind: 'failed' }));

/** The buyer's latest checkouts, newest first; `undefined` when unreadable. */
export const readBuyerOrders = async (
  token: string,
): Promise<readonly BuyerOrder[] | undefined> => {
  const payload = await readJson(
    `${orderServiceUrl()}/checkout-group?sort=-placedAt&pageSize=20`,
    token,
  );
  return payload === undefined ? undefined : buyerOrdersOf(payload);
};

/** The buyer's statement with one vendor; `undefined` when unreadable. */
export const readBuyerStatement = async (
  token: string,
  vendorId: string,
): Promise<BuyerStatement | undefined> =>
  buyerStatementOf(
    await readJson(
      `${salesServiceUrl()}/buyer-link/${encodeURIComponent(vendorId)}/statement`,
      token,
    ),
  );

/**
 * Spend an invitation, or end a link, on the buyer's own session. `true` when
 * sales-service took it.
 */
export const postAsBuyer = (
  token: string,
  path: string,
  body: unknown,
  idempotencyKey?: string,
): Promise<boolean> =>
  requestFetch(`${salesServiceUrl()}${path}`, {
    method: 'POST',
    headers: {
      ...bearerHeader(token),
      'content-type': 'application/json',
      ...(idempotencyKey === undefined
        ? {}
        : { 'idempotency-key': idempotencyKey }),
    },
    body: JSON.stringify(body),
  })
    .then(response => response.ok)
    .catch(() => false);
