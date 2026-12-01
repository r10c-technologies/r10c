import 'fake-indexeddb/auto';

import { assertWizardDefinition } from '@entifix/core';
import { useDraftsState } from '@entifix/next-shell';
import { EntifixQueryProvider } from '@entifix/react-integration';
import type { SheetTable } from '@r10c/utils-ts-sheet';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type {
  CustomerImportOutcome,
  CustomerImportPort,
} from './client-types.js';
import {
  CUSTOMER_IMPORT_ADDRESS,
  CUSTOMER_IMPORT_WIZARD,
  customerColumnLabel,
  customerImportPayloadOf,
  CustomerImportWizard,
  isCustomerSheetImportable,
  readCustomerSheetOf,
  sheetLocaleOf,
} from './customer-import-wizard.js';
import { SalesProvider } from './sales-context.js';

let search = new URLSearchParams();
const push = vi.fn((url: string) => {
  search = new URLSearchParams(new URL(url, 'http://localhost').search);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  usePathname: () => '/es/wizards/import-customers',
  useSelectedLayoutSegments: () => ['wizards', 'import-customers'],
  useSearchParams: () => search,
  useParams: () => ({}),
}));

const SHEET: SheetTable = [
  ['Nombre', 'NIT o CUI', 'Límite de crédito', 'Saldo inicial'],
  ['Constructora Sol', '576937-K', '5000', '1250'],
  ['Taller Luna', '', 'mucho', ''],
  ['Pinturas Sur', '', '', ''],
];

/** The sheet the fake reads, or `unreadable` for a file it cannot. */
let table: SheetTable | 'unreadable' = SHEET;
let outcome: CustomerImportOutcome = { ok: true, id: 'import-1' };
const submitted: { key: string; payload: unknown }[] = [];

const port: CustomerImportPort = {
  readTable: () =>
    table === 'unreadable'
      ? Promise.reject(new TypeError('not a sheet'))
      : Promise.resolve(table),
  submit: (key, payload) => {
    submitted.push({ key, payload });
    return Promise.resolve(outcome);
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
        <CustomerImportWizard {...props} />
      </SalesProvider>
    </EntifixQueryProvider>,
  );

const click = async (name: string | RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

const upload = async () => {
  await userEvent.upload(
    await screen.findByLabelText('Hoja de clientes'),
    new File(['x'], 'clientes.csv', { type: 'text/csv' }),
  );
};

beforeEach(() => {
  table = SHEET;
  outcome = { ok: true, id: 'import-1' };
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
  it('is a sheet and its review, addressed as a wizard', () => {
    expect(() => assertWizardDefinition(CUSTOMER_IMPORT_WIZARD)).not.toThrow();
    expect(CUSTOMER_IMPORT_WIZARD.steps.map(step => step.kind)).toEqual([
      'form',
      'summary',
    ]);
    expect(CUSTOMER_IMPORT_ADDRESS).toBe('wizard:customer-import');
  });

  it('reads a sheet only once one was kept, and imports one with a row', () => {
    const none = readCustomerSheetOf({});
    const kept = readCustomerSheetOf({
      fileName: 'a.csv',
      key: 'k',
      rows: [{ rowNumber: 2, name: 'Sol' }],
      problems: [],
      readable: [{ rowNumber: 2, name: 'Sol' }],
      unread: [],
    });

    expect(isCustomerSheetImportable(none)).toBe(false);
    expect(isCustomerSheetImportable(kept)).toBe(true);
    expect(
      isCustomerSheetImportable({
        ...kept,
        problems: [{ rowNumber: 1, code: 'x' }],
      }),
    ).toBe(false);
    // A draft kept before `readable` existed is no sheet at all.
    expect(
      readCustomerSheetOf({ fileName: 'a.csv', key: 'k', rows: [] }),
    ).toEqual(none);
    expect(customerColumnLabel({ name: 'Nombre' } as never, 'name')).toBe(
      'Nombre',
    );
    expect(customerColumnLabel({} as never, undefined)).toBe('');
    expect([
      sheetLocaleOf('en'),
      sheetLocaleOf('es'),
      sheetLocaleOf('fr'),
    ]).toEqual(['en', 'es', 'es']);
  });

  it('sends every row read, and only the refusals reading a cell can make', () => {
    const row = { rowNumber: 2, name: 'Sol' };
    const refused = { rowNumber: 4, name: 'Luna', email: 'x' };
    expect(
      customerImportPayloadOf({
        fileName: 'clientes.csv',
        key: 'k',
        rows: [row],
        problems: [],
        readable: [row, refused],
        unread: [
          {
            rowNumber: 3,
            code: 'customerImportCellInvalid',
            column: 'creditLimit',
          },
          { rowNumber: 5, code: 'customerImportDuplicate', column: 'name' },
          { rowNumber: 1, code: 'customerImportCellInvalid' },
        ],
      }),
    ).toEqual({
      fileName: 'clientes.csv',
      rows: [row, refused],
      unread: [
        {
          rowNumber: 3,
          code: 'customerImportCellInvalid',
          column: 'creditLimit',
        },
      ],
    });
  });
});

describe('importing a sheet', () => {
  it('reads it, shows each refused row, and submits every row under one key', async () => {
    renderWizard();

    await upload();
    expect(await screen.findByTestId('customer-import-read')).toHaveTextContent(
      'clientes.csv: 2 filas listas, 1 con problemas.',
    );
    await click('Continuar');

    expect(
      await screen.findByTestId('customer-import-ready'),
    ).toHaveTextContent('Filas que se importarán: 2');
    expect(screen.getByTestId('customer-import-identified')).toHaveTextContent(
      'Filas con NIT o CUI: 1.',
    );
    expect(screen.getByTestId('customer-import-owing')).toHaveTextContent(
      'Filas con saldo inicial: 1.',
    );
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/3.*Límite de crédito.*no se pudo leer/);

    await click(/Finalizar|Crear|Importar/);

    expect(submitted).toEqual([
      {
        key: expect.any(String),
        payload: {
          fileName: 'clientes.csv',
          rows: [
            expect.objectContaining({
              rowNumber: 2,
              name: 'Constructora Sol',
              taxIdType: 'nit',
              currency: 'GTQ',
              creditLimit: 500_000,
              openingBalance: 125_000,
            }),
            { rowNumber: 4, name: 'Pinturas Sur' },
          ],
          // Row 3 could not be read, so it goes for the record to count.
          unread: [
            {
              rowNumber: 3,
              code: 'customerImportCellInvalid',
              column: 'creditLimit',
            },
          ],
        },
      },
    ]);
    expect(push).toHaveBeenCalledWith('/es/sales/customer-import/import-1');
  });

  it('hands the record to a host that says where to go', async () => {
    const onFinished = vi.fn();
    table = [['Nombre'], ['Taller Luna']];
    renderWizard({ onFinished });

    await upload();
    await click('Continuar');
    expect(await screen.findByTestId('customer-import-ready')).toBeVisible();
    expect(screen.queryByTestId('customer-import-identified')).toBeNull();
    expect(screen.queryByTestId('customer-import-owing')).toBeNull();
    expect(screen.queryByTestId('customer-import-rejected')).toBeNull();
    await click(/Finalizar|Crear|Importar/);

    expect(onFinished).toHaveBeenCalledWith({ id: 'import-1' });
  });

  it('names a refusal and keeps the review open', async () => {
    outcome = { ok: false, code: 'customerImportTooLarge' };
    renderWizard();

    await upload();
    await click('Continuar');
    await click(/Finalizar|Crear|Importar/);

    expect(
      await screen.findByTestId('customer-import-failed'),
    ).toHaveTextContent(/no se completó.*más clientes/);
    expect(push).not.toHaveBeenCalledWith(
      expect.stringContaining('/sales/customer-import/'),
    );
  });
});

describe('a sheet that cannot be imported', () => {
  it('will not move on without a sheet that has a row', async () => {
    renderWizard();

    fireEvent.change(await screen.findByLabelText('Hoja de clientes'), {
      target: { files: [] },
    });
    await click('Continuar');

    expect(
      await screen.findByText(/al menos un cliente que se pueda importar/),
    ).toBeInTheDocument();
  });

  it('says a file it could not read was not read', async () => {
    table = 'unreadable';
    renderWizard();

    await upload();

    expect(
      await screen.findByText(/No se pudo leer este archivo/),
    ).toBeInTheDocument();
  });

  it('reports what is wrong with the sheet as a whole', async () => {
    table = [
      ['Nombre', 'Apodo'],
      ['Sol', 'el de la esquina'],
    ];
    renderWizard({ step: 'preview' });

    await upload();

    expect(
      await screen.findByTestId('customer-import-sheet-problems'),
    ).toHaveTextContent(/columna que no conocemos/);
    await click('Continuar');
    expect(
      await screen.findByText(/al menos un cliente que se pueda importar/),
    ).toBeInTheDocument();
  });
});

describe('moving back', () => {
  it('returns a step with Back, and to a walked step from the stepper', async () => {
    renderWizard();

    await upload();
    await click('Continuar');
    await click('Atrás');
    expect(
      await screen.findByLabelText('Hoja de clientes'),
    ).toBeInTheDocument();

    await click('Continuar');
    await click('Volver a Archivo');
    expect(
      await screen.findByLabelText('Hoja de clientes'),
    ).toBeInTheDocument();
  });
});
