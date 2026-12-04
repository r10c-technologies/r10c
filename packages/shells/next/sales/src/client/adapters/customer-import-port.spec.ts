import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CUSTOMER_IMPORT_URL,
  CUSTOMER_PRICE_IMPORT_URL,
  makeCustomerImportPort,
} from './customer-import-port.js';

const respond = (status: number, body: unknown) =>
  vi.fn(() =>
    Promise.resolve(
      new Response(body === undefined ? 'not json' : JSON.stringify(body), {
        status,
      }),
    ),
  );

const payload = { fileName: 'clientes.csv', rows: [] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the customer import route', () => {
  it('posts the rows under the key, as an RFC 9651 string, and answers the record id', async () => {
    const fetcher = respond(200, { data: { id: 'import-1' } });

    const outcome = await makeCustomerImportPort({ fetcher }).submit(
      'key-1',
      payload,
    );

    expect(outcome).toEqual({ ok: true, id: 'import-1' });
    expect(fetcher).toHaveBeenCalledWith(CUSTOMER_IMPORT_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': '"key-1"',
      },
      body: JSON.stringify(payload),
    });
  });

  it('posts a price sheet to its own verb', async () => {
    const fetcher = respond(200, { data: { id: 'import-2' } });
    const prices = { fileName: 'precios.csv', locale: 'es' as const, rows: [] };

    const outcome = await makeCustomerImportPort({ fetcher }).submitPrices(
      'key-2',
      prices,
    );

    expect(outcome).toEqual({ ok: true, id: 'import-2' });
    expect(fetcher).toHaveBeenCalledWith(
      CUSTOMER_PRICE_IMPORT_URL,
      expect.objectContaining({ body: JSON.stringify(prices) }),
    );
  });

  it('answers a refusal by its code, or unexpected without one', async () => {
    const coded = await makeCustomerImportPort({
      fetcher: respond(400, { code: 'customerImportTooLarge' }),
    }).submit('k', payload);
    const uncoded = await makeCustomerImportPort({
      fetcher: respond(500, undefined),
    }).submit('k', payload);
    const bare = await makeCustomerImportPort({
      fetcher: respond(500, {}),
    }).submit('k', payload);

    expect(coded).toEqual({ ok: false, code: 'customerImportTooLarge' });
    expect(uncoded).toEqual({ ok: false, code: 'unexpected' });
    expect(bare).toEqual({ ok: false, code: 'unexpected' });
  });

  it('answers unexpected when the request never reached the service', async () => {
    const outcome = await makeCustomerImportPort({
      fetcher: vi.fn(() => Promise.reject(new TypeError('offline'))),
    }).submit('k', payload);

    expect(outcome).toEqual({ ok: false, code: 'unexpected' });
  });

  it('posts through the global fetch in a browser', async () => {
    const fetcher = respond(200, { data: { id: 'import-2' } });
    vi.stubGlobal('fetch', fetcher);

    const outcome = await makeCustomerImportPort().submit('k', payload);

    expect(outcome).toEqual({ ok: true, id: 'import-2' });
  });
});
