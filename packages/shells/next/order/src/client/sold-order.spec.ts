import {
  http,
  HttpResponse,
  setupEntifixServer,
} from '@entifix/testing-unit/http';
import { describe, expect, it } from 'vitest';

import { readOrderOfGroup } from './sold-order.js';

const SERVICE = 'http://order-service:3105/api';

const configuration = {
  uri: [{ key: 'order-service-domain', value: SERVICE }],
};

const page = (items: readonly Record<string, unknown>[]) =>
  HttpResponse.json({
    meta: { type: 'entityPage', entity: 'product-order' },
    data: { items, total: items.length, request: {} },
  });

let answer: () => Response = () => page([]);
const asked: string[] = [];

setupEntifixServer(
  http.get('*/api/config', () => HttpResponse.json(configuration)),
  http.get(`${SERVICE}/product-order`, ({ request }) => {
    asked.push(new URL(request.url).searchParams.get('rsql') ?? '');
    return answer();
  }),
);

describe('readOrderOfGroup', () => {
  it('reads the order a checkout wrote, narrowed to its group', async () => {
    answer = () =>
      page([
        {
          id: 'product-order-1',
          number: '7KQ4-M2XD',
          groupId: 'till-flow-1',
          totalAmount: 6499,
          currency: 'GTQ',
        },
      ]);

    await expect(readOrderOfGroup('till-flow-1')).resolves.toEqual({
      id: 'product-order-1',
      number: '7KQ4-M2XD',
      totalAmount: 6499,
      currency: 'GTQ',
    });
    expect(asked.at(-1)).toMatch(/groupId==.?till-flow-1/);
  });

  it('is no order when the group has none', async () => {
    answer = () => page([]);
    await expect(readOrderOfGroup('g')).resolves.toBeUndefined();
  });

  it('is no order when the read fails, since the sale is already recorded', async () => {
    answer = () => HttpResponse.json({ status: 403 }, { status: 403 });
    await expect(readOrderOfGroup('g')).resolves.toBeUndefined();
  });
});
