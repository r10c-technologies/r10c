import type { Page } from '@playwright/test';
import { http, HttpResponse } from 'msw';

import {
  CUSTOMER_IMPORT_VERB_URL,
  expect,
  record,
  test,
} from './support/fixtures';

/**
 * A vendor's customers loaded from a sheet
 * ([ADR 0088](../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md) §8).
 *
 * What only a browser proves: the sheet is parsed **here** and never
 * uploaded, a refused row is named before anything is sent, the request
 * carries the rows and an `Idempotency-Key`, and the vendor lands on the
 * import's own record. The service's half — one unit per row, the replay, the
 * opening balance's aging — is `fleet-e2e`'s `customer-import.live.spec.ts`.
 */

const WIZARD = '/es/wizards/import-customers';

const SHEET = [
  'Nombre;NIT o CUI;Límite de crédito;Saldo inicial;Fecha del saldo',
  'Constructora Norte;576937-K;5.000,00;1.250,00;16/09/2026',
  'Taller Luna;;;;',
  'Pinturas Sur;;mucho;;',
].join('\n');

const choose = async (page: Page, sheet: string, name = 'clientes.csv') => {
  await page.getByLabel('Hoja de clientes').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(sheet, 'utf8'),
  });
};

test('reads the sheet in the browser and names every refused row', async ({
  page,
}) => {
  await page.goto(WIZARD);

  await choose(page, SHEET);
  await expect(page.getByTestId('customer-import-read')).toHaveText(
    'clientes.csv: 2 filas listas, 1 con problemas.',
  );
  await page.getByTestId('wizard-next').click();

  await expect(page.getByTestId('customer-import-ready')).toHaveText(
    'Filas que se importarán: 2',
  );
  await expect(page.getByTestId('customer-import-owing')).toContainText(
    'Filas con saldo inicial: 1.',
  );
  const rows = page.getByRole('table').getByRole('row');
  await expect(rows.nth(1)).toContainText('Límite de crédito');
  await expect(rows.nth(1)).toContainText('no se pudo leer');
});

test('submits the rows under one key and lands on the import', async ({
  page,
  network,
}) => {
  const sent: { key?: string | null; body?: unknown } = {};
  network.use(
    http.post(CUSTOMER_IMPORT_VERB_URL, async ({ request }) => {
      sent.key = request.headers.get('idempotency-key');
      sent.body = await request.json();
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'customer-import' },
        data: {
          id: 'customer-import-1',
          fileName: 'clientes.csv',
          status: 'completed',
          rowCount: 1,
          createdCount: 1,
          updatedCount: 0,
          rejectedCount: 0,
        },
      });
    }),
  );

  await page.goto(WIZARD);
  await choose(page, SHEET);
  // Move on once the sheet says what it read, never while it is reading.
  await expect(page.getByTestId('customer-import-read')).toBeVisible();
  await page.getByTestId('wizard-next').click();
  await page.getByRole('button', { name: 'Finalizar' }).click();

  await expect(page).toHaveURL(/\/sales\/customer-import\/customer-import-1$/);
  expect(sent.key).toMatch(/^"[0-9a-f-]{36}"$/);
  expect(sent.body).toEqual({
    fileName: 'clientes.csv',
    rows: [
      {
        rowNumber: 2,
        name: 'Constructora Norte',
        taxIdType: 'nit',
        taxId: '576937-K',
        currency: 'GTQ',
        creditLimit: 500_000,
        openingBalance: 125_000,
        openingDate: '2026-09-16',
      },
      { rowNumber: 3, name: 'Taller Luna' },
    ],
    // Row 4 could not be read, so it goes apart for the record to count.
    unread: [
      {
        rowNumber: 4,
        code: 'customerImportCellInvalid',
        column: 'creditLimit',
      },
    ],
  });
});

test('lists what each import did, and offers no way to write one', async ({
  page,
}) => {
  await page.goto('/es/sales/customer-import');

  await expect(record(page, 'clientes-ferreteria.csv')).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Importar clientes' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Nuevo|^Nueva/ })).toHaveCount(
    0,
  );

  await page.goto('/es/sales/customer-import/customer-import-1');
  await expect(page.getByText('clientes-ferreteria.csv').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
});
