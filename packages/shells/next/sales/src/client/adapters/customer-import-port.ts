import { readSheetTable } from '@r10c/utils-ts-sheet';

import type {
  CustomerImportOutcome,
  CustomerImportPort,
} from '../client-types';

/** Where the import verb is served, through the host's sales proxy. */
export const CUSTOMER_IMPORT_URL = '/api/sales/customer-import/import';

/** Where a price sheet's verb is served (ADR 0088 §10). */
export const CUSTOMER_PRICE_IMPORT_URL =
  '/api/sales/customer-import/import-prices';

/** The refusal's `code`, from a problem body; `unexpected` when it has none. */
const codeOf = async (response: Response): Promise<string> => {
  const body = (await response.json().catch(() => undefined)) as
    { readonly code?: unknown } | undefined;
  return typeof body?.code === 'string' ? body.code : 'unexpected';
};

/**
 * The customer import's browser half (ADR 0088 §8): the shared sheet reader
 * and the import route. `fetcher` is the global `fetch` in a browser.
 */
export const makeCustomerImportPort = (
  options: { readonly fetcher?: typeof fetch } = {},
): CustomerImportPort => {
  const submitTo =
    (url: string) =>
    async (key: string, payload: unknown): Promise<CustomerImportOutcome> => {
      const response = await (options.fetcher ?? fetch)(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // An RFC 9651 String: the import's id and the root of every row's
          // claim, minted once per sheet and kept in the wizard's draft.
          'idempotency-key': `"${key}"`,
        },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
      if (response === undefined) return { ok: false, code: 'unexpected' };
      if (!response.ok) return { ok: false, code: await codeOf(response) };
      const body = (await response.json()) as {
        readonly data: { readonly id: string };
      };
      return { ok: true, id: body.data.id };
    };
  return {
    readTable: readSheetTable,
    submit: submitTo(CUSTOMER_IMPORT_URL),
    submitPrices: submitTo(CUSTOMER_PRICE_IMPORT_URL),
  };
};
