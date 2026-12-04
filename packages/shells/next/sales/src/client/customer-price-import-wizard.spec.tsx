import 'fake-indexeddb/auto';

import { useDraftsState } from '@entifix/next-shell';
import { EntifixQueryProvider } from '@entifix/react-integration';
import type { SheetTable } from '@r10c/utils-ts-sheet';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { CustomerImportPort } from './client-types.js';
import {
  CUSTOMER_PRICE_IMPORT_ADDRESS,
  CustomerPriceImportWizard,
  customerPricePayloadOf,
} from './customer-price-import-wizard.js';
import { SalesProvider } from './sales-context.js';

let search = new URLSearchParams();
const push = vi.fn((url: string) => {
  search = new URLSearchParams(new URL(url, 'http://localhost').search);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  usePathname: () => '/es/wizards/import-customer-prices',
  useSelectedLayoutSegments: () => ['wizards', 'import-customer-prices'],
  useSearchParams: () => search,
  useParams: () => ({}),
}));

const SHEET: SheetTable = [
  ['NIT o CUI', 'SKU', 'Precio'],
  ['576937-K', 'TOR-14', '8,50'],
  ['', 'TOR-14', '1'],
  ['1234567', 'CAB-2', ''],
];

const submitted: { key: string; payload: unknown }[] = [];
let table: SheetTable = SHEET;

const port: CustomerImportPort = {
  readTable: () => Promise.resolve(table),
  submit: () => Promise.reject(new Error('not this sheet')),
  submitPrices: (key, payload) => {
    submitted.push({ key, payload });
    return Promise.resolve({ ok: true, id: 'import-2' });
  },
};

const renderWizard = (
  props: { step?: string; onFinished?: (r: { id: string }) => void } = {},
) =>
  render(
    <EntifixQueryProvider>
      <SalesProvider
        adapters={{ ...createClientAdapters(), customerImport: port }}
      >
        <CustomerPriceImportWizard {...props} />
      </SalesProvider>
    </EntifixQueryProvider>,
  );

const click = async (name: string | RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

beforeEach(() => {
  table = SHEET;
  submitted.length = 0;
  push.mockClear();
  search = new URLSearchParams();
  useDraftsState.setState({ drafts: {} });
  vi.spyOn(useDraftsState.persist, 'rehydrate').mockResolvedValue(undefined);
});

afterEach(() => {
  useDraftsState.setState({ drafts: {} });
});

describe('the definition', () => {
  it('is addressed as a wizard', () => {
    expect(CUSTOMER_PRICE_IMPORT_ADDRESS).toBe('wizard:customer-price-import');
  });

  it('sends every row read in the locale its prices are written, and only a cell it could not read', () => {
    const row = { rowNumber: 2, taxId: '1', sku: 'A', price: '1.5' };
    expect(
      customerPricePayloadOf('en-US')({
        fileName: 'prices.csv',
        key: 'k',
        rows: [row],
        problems: [],
        readable: [row],
        unread: [
          { rowNumber: 3, code: 'customerImportCellInvalid', column: 'sku' },
          { rowNumber: 1, code: 'customerImportCellInvalid' },
          { rowNumber: 4, code: 'customerImportDuplicate', column: 'sku' },
        ],
      }),
    ).toEqual({
      fileName: 'prices.csv',
      locale: 'es',
      rows: [row],
      unread: [
        { rowNumber: 3, code: 'customerImportCellInvalid', column: 'sku' },
      ],
    });
    expect(
      customerPricePayloadOf('en')({
        fileName: 'p.csv',
        key: 'k',
        rows: [],
        problems: [],
        readable: [],
        unread: [],
      }).locale,
    ).toBe('en');
  });
});

describe('importing a price sheet', () => {
  it('says nothing is set when every row takes a price off', async () => {
    table = [
      ['NIT o CUI', 'SKU', 'Precio'],
      ['576937-K', 'TOR-14', ''],
    ];
    renderWizard();

    await userEvent.upload(
      await screen.findByLabelText('Hoja de precios'),
      new File(['x'], 'precios.csv', { type: 'text/csv' }),
    );
    await click('Continuar');

    expect(
      await screen.findByTestId('customer-price-import-removing'),
    ).toBeVisible();
    expect(screen.queryByTestId('customer-price-import-setting')).toBeNull();
  });

  it('counts the prices set and taken off, and submits every row under one key', async () => {
    const onFinished = vi.fn();
    renderWizard({ onFinished });

    await userEvent.upload(
      await screen.findByLabelText('Hoja de precios'),
      new File(['x'], 'precios.csv', { type: 'text/csv' }),
    );
    expect(
      await screen.findByTestId('customer-price-import-read'),
    ).toHaveTextContent('precios.csv: 2 filas listas, 1 con problemas.');
    await click('Continuar');

    expect(
      await screen.findByTestId('customer-price-import-setting'),
    ).toHaveTextContent('Filas que ponen un precio: 1');
    expect(
      screen.getByTestId('customer-price-import-removing'),
    ).toHaveTextContent('Filas sin precio: 1.');
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/3.*NIT o CUI/);

    await click(/Finalizar|Crear|Importar/);

    expect(submitted).toEqual([
      {
        key: expect.any(String),
        payload: {
          fileName: 'precios.csv',
          locale: 'es',
          rows: [
            { rowNumber: 2, taxId: '576937-K', sku: 'TOR-14', price: '8,50' },
            { rowNumber: 4, taxId: '1234567', sku: 'CAB-2' },
          ],
          unread: [
            {
              rowNumber: 3,
              code: 'customerImportCellInvalid',
              column: 'taxId',
            },
          ],
        },
      },
    ]);
    expect(onFinished).toHaveBeenCalledWith({ id: 'import-2' });
  });

  it('opens the record on the route when no host says where to go', async () => {
    table = [
      ['NIT or CUI', 'SKU', 'Price'],
      ['576937-K', 'TOR-14', '8.50'],
    ];
    renderWizard({ step: 'preview' });

    await userEvent.upload(
      await screen.findByLabelText('Hoja de precios'),
      new File(['x'], 'precios.csv', { type: 'text/csv' }),
    );
    await click('Continuar');
    expect(
      await screen.findByTestId('customer-price-import-setting'),
    ).toBeVisible();
    expect(screen.queryByTestId('customer-price-import-removing')).toBeNull();
    await click(/Finalizar|Crear|Importar/);

    expect(push).toHaveBeenCalledWith('/es/sales/customer-import/import-2');
  });
});
