import type { Page } from '@playwright/test';
import { http, HttpResponse } from 'msw';

import {
  CUSTOMER_PRICE_IMPORT_VERB_URL,
  expect,
  test,
} from './support/fixtures';

/**
 * Customers' own prices from a sheet of `NIT | SKU | Precio`
 * ([ADR 0088](../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md) §10).
 *
 * What only a browser proves: the sheet is parsed here, a row naming no
 * customer is refused before anything is sent, the request carries each
 * price as typed with the locale it is written in, and the vendor lands on
 * the import's record. Which customer and product a row names is the
 * service's to say — `fleet-e2e`'s `customer-price-import.live.spec.ts`.
 */

const WIZARD = '/es/wizards/import-customer-prices';

const SHEET = [
  'NIT o CUI;SKU;Precio',
  '576937-K;TOR-14;8.50',
  ';TOR-14;1',
  '1234567;CAB-2;',
].join('\n');

const choose = async (page: Page) => {
  await page.getByLabel('Hoja de precios').setInputFiles({
    name: 'precios.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(SHEET, 'utf8'),
  });
};

test('reads the price sheet in the browser and counts what each row asks', async ({
  page,
}) => {
  await page.goto(WIZARD);

  await choose(page);
  await expect(page.getByTestId('customer-price-import-read')).toHaveText(
    'precios.csv: 2 filas listas, 1 con problemas.',
  );
  await page.getByTestId('wizard-next').click();

  await expect(page.getByTestId('customer-price-import-setting')).toHaveText(
    'Filas que ponen un precio: 1',
  );
  await expect(
    page.getByTestId('customer-price-import-removing'),
  ).toContainText('Filas sin precio: 1.');
  await expect(page.getByRole('table').getByRole('row').nth(1)).toContainText(
    'NIT o CUI',
  );
});

test('submits the rows under one key, in the sheet’s locale, and lands on the import', async ({
  page,
  network,
}) => {
  const sent: { key?: string | null; body?: unknown } = {};
  network.use(
    http.post(CUSTOMER_PRICE_IMPORT_VERB_URL, async ({ request }) => {
      sent.key = request.headers.get('idempotency-key');
      sent.body = await request.json();
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'customer-import' },
        data: {
          id: 'customer-import-1',
          fileName: 'precios.csv',
          sheet: 'prices',
          status: 'completed',
          rowCount: 2,
          createdCount: 1,
          updatedCount: 1,
          rejectedCount: 0,
        },
      });
    }),
  );

  await page.goto(WIZARD);
  await choose(page);
  await expect(page.getByTestId('customer-price-import-read')).toBeVisible();
  await page.getByTestId('wizard-next').click();
  await page.getByRole('button', { name: 'Finalizar' }).click();

  await expect(page).toHaveURL(/\/sales\/customer-import\/customer-import-1$/);
  expect(sent.key).toMatch(/^"[0-9a-f-]{36}"$/);
  expect(sent.body).toEqual({
    fileName: 'precios.csv',
    locale: 'es',
    rows: [
      { rowNumber: 2, taxId: '576937-K', sku: 'TOR-14', price: '8.50' },
      { rowNumber: 4, taxId: '1234567', sku: 'CAB-2' },
    ],
    unread: [
      { rowNumber: 3, code: 'customerImportCellInvalid', column: 'taxId' },
    ],
  });
});
