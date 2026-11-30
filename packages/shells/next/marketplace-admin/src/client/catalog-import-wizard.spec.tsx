import 'fake-indexeddb/auto';

import { assertWizardDefinition } from '@entifix/core';
import { useDraftsState } from '@entifix/next-shell';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import {
  CATALOG_IMPORT_WIZARD,
  CatalogImportWizard,
  columnLabel,
  importPayloadOf,
  isImportable,
  readSheetOf,
  sheetLocaleOf,
} from './catalog-import-wizard.js';
import type {
  CatalogImportOutcome,
  CatalogImportPort,
  ImportTable,
} from './client-types.js';
import { MarketplaceAdminAdaptersProvider } from './marketplace-admin-context/marketplace-admin-context.js';

let search = new URLSearchParams();
const push = vi.fn((url: string) => {
  search = new URLSearchParams(new URL(url, 'http://localhost').search);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  usePathname: () => '/es/wizards/import-catalog',
  useSelectedLayoutSegments: () => ['wizards', 'import-catalog'],
  useSearchParams: () => search,
  useParams: () => ({}),
}));

const SHEET: ImportTable = [
  ['Nombre', 'Precio', 'Marca'],
  ['Tornillo', '1.50', 'Truper'],
  ['Clavo', 'gratis', ''],
];

/** The sheet the fake reads, or `unreadable` for a file it cannot. */
let table: ImportTable | 'unreadable' = SHEET;
let outcome: CatalogImportOutcome = { ok: true, id: 'import-1' };
const submitted: { key: string; payload: unknown }[] = [];

const port: CatalogImportPort = {
  readTable: () =>
    table === 'unreadable'
      ? Promise.reject(new TypeError('not a sheet'))
      : Promise.resolve(table),
  references: () =>
    Promise.resolve({
      brands: [{ id: 'b-1', name: 'Truper' }],
      categories: [],
      deviceModels: [],
      terms: [],
    }),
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
      <MarketplaceAdminAdaptersProvider
        adapters={{ ...createClientAdapters(), catalogImport: port }}
      >
        <CatalogImportWizard {...props} />
      </MarketplaceAdminAdaptersProvider>
    </EntifixQueryProvider>,
  );

const click = async (name: string | RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

const upload = async () => {
  await userEvent.upload(
    await screen.findByLabelText('Hoja del catálogo'),
    new File(['x'], 'catalogo.csv', { type: 'text/csv' }),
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
  it('is three steps ending in a review', () => {
    expect(() => assertWizardDefinition(CATALOG_IMPORT_WIZARD)).not.toThrow();
    expect(CATALOG_IMPORT_WIZARD.steps.map(step => step.kind)).toEqual([
      'choice',
      'form',
      'summary',
    ]);
  });

  it('reads a sheet only once one was kept, and imports one with a row', () => {
    const none = readSheetOf({});
    const kept = readSheetOf({
      fileName: 'a.csv',
      key: 'k',
      rows: [{ rowNumber: 2 }],
      problems: [],
    });

    expect(isImportable(none)).toBe(false);
    expect(isImportable(kept)).toBe(true);
    expect(
      isImportable({ ...kept, problems: [{ rowNumber: 1, code: 'x' }] }),
    ).toBe(false);
    expect(columnLabel({ price: 'Precio' } as never, 'price')).toBe('Precio');
    expect(columnLabel({} as never, undefined)).toBe('');
    expect([
      sheetLocaleOf('en'),
      sheetLocaleOf('es'),
      sheetLocaleOf('fr'),
    ]).toEqual(['en', 'es', 'es']);
  });
});

describe('importing a sheet', () => {
  it('reads it, shows each refused row, and submits every row under one key', async () => {
    renderWizard();

    await click(/Publicados/);
    await click('Continuar');
    await upload();
    expect(await screen.findByTestId('catalog-import-read')).toHaveTextContent(
      'catalogo.csv: 1 filas listas, 1 con problemas.',
    );
    await click('Continuar');

    expect(await screen.findByTestId('catalog-import-ready')).toHaveTextContent(
      'Filas que se importarán: 1',
    );
    expect(screen.getByTestId('catalog-import-mode')).toHaveTextContent(
      'Publicados',
    );
    expect(screen.queryByTestId('catalog-import-coded')).toBeNull();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/3.*Precio.*no se pudo leer/);

    await click(/Finalizar|Crear|Importar/);

    expect(submitted).toEqual([
      {
        key: expect.any(String),
        payload: {
          fileName: 'catalogo.csv',
          mode: 'publish',
          rows: [
            expect.objectContaining({
              rowNumber: 2,
              name: 'Tornillo',
              brandId: 'b-1',
              amount: 150,
            }),
          ],
          // Row 3 could not be read, so it goes for the record to count as
          // rejected rather than vanish from it (#786).
          unread: [
            { rowNumber: 3, code: 'importCellInvalid', column: 'price' },
          ],
        },
      },
    ]);
    expect(push).toHaveBeenCalledWith('/es/catalog/catalog-import/import-1');
  });

  it('says how many rows name other products by their SKU', async () => {
    table = [
      ['SKU', 'Nombre', 'Precio', 'Kit', 'Sugerir con'],
      ['TOR-1', 'Tornillo', '1', '', ''],
      ['KIT-1', 'Kit', '3', 'TOR-1 × 2', 'TOR-1'],
    ];
    renderWizard();

    await click('Continuar');
    await upload();
    await click('Continuar');

    expect(
      await screen.findByTestId('catalog-import-linked'),
    ).toHaveTextContent('Filas que nombran otros productos por su SKU: 1.');
  });

  it('hands the record to a host that says where to go', async () => {
    const onFinished = vi.fn();
    table = [
      ['SKU', 'Nombre', 'Precio'],
      ['TOR-1', 'Tornillo', '1'],
      ['', 'Tuerca', '1'],
    ];
    renderWizard({ onFinished });

    await click('Continuar');
    await upload();
    await click('Continuar');
    expect(await screen.findByTestId('catalog-import-ready')).toBeVisible();
    expect(screen.getByTestId('catalog-import-coded')).toHaveTextContent(
      'Filas con SKU: 1.',
    );
    expect(screen.queryByTestId('catalog-import-linked')).toBeNull();
    expect(screen.queryByTestId('catalog-import-rejected')).toBeNull();
    await click(/Finalizar|Crear|Importar/);

    expect(onFinished).toHaveBeenCalledWith({ id: 'import-1' });
    expect((submitted[0]?.payload as { mode: string }).mode).toBe('draft');
  });

  it('names a refusal and keeps the review open', async () => {
    outcome = { ok: false, code: 'importTooLarge' };
    renderWizard();

    await click('Continuar');
    await upload();
    await click('Continuar');
    await click(/Finalizar|Crear|Importar/);

    expect(
      await screen.findByTestId('catalog-import-failed'),
    ).toHaveTextContent(/no se completó.*más filas/);
    expect(push).not.toHaveBeenCalledWith(
      expect.stringContaining('/catalog/catalog-import/'),
    );
  });
});

describe('a sheet that cannot be imported', () => {
  it('will not move on without a sheet that has a row', async () => {
    renderWizard();

    await click('Continuar');
    fireEvent.change(await screen.findByLabelText('Hoja del catálogo'), {
      target: { files: [] },
    });
    await click('Continuar');

    expect(
      await screen.findByText(/al menos un producto que se pueda importar/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Hoja del catálogo')).toBeInTheDocument();
  });

  it('says a file it could not read was not read', async () => {
    table = 'unreadable';
    renderWizard();

    await click('Continuar');
    await upload();

    expect(
      await screen.findByText(/No se pudo leer este archivo/),
    ).toBeInTheDocument();
  });

  it('reports what is wrong with the sheet as a whole', async () => {
    table = [
      ['Nombre', 'Precio', 'Peso'],
      ['Tornillo', '1', '2 kg'],
    ];
    renderWizard({ step: 'preview' });

    await click('Continuar');
    await upload();

    expect(
      await screen.findByTestId('catalog-import-sheet-problems'),
    ).toHaveTextContent(/columna que no conocemos/);
    await click('Continuar');
    expect(
      await screen.findByText(/al menos un producto que se pueda importar/),
    ).toBeInTheDocument();
  });
});

describe('moving back', () => {
  it('returns a step with Back, and to a walked step from the stepper', async () => {
    renderWizard();

    await click('Continuar');
    await click('Atrás');
    expect(await screen.findByText(/Cómo deben quedar/)).toBeInTheDocument();

    await click('Continuar');
    await click('Volver a Modo');
    expect(await screen.findByText(/Cómo deben quedar/)).toBeInTheDocument();
  });
});

describe('a unit the sheet misspells (#786)', () => {
  it('names the units it reads beside the refusal', async () => {
    table = [
      ['Nombre', 'Precio', 'Unidad'],
      ['Tornillo', '1.50', 'UN'],
      ['Cable', '4', 'CAJA'],
    ];
    renderWizard();

    await click(/Publicados/);
    await click('Continuar');
    await upload();
    await click('Continuar');

    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/3.*Unidad.*Unidades que se leen: UN, /);
  });
});

describe('importPayloadOf (#786)', () => {
  const row = { rowNumber: 2, name: 'Tornillo' } as never;
  const refused = { rowNumber: 4, name: 'Tuerca' } as never;

  it('sends every row read, and only the refusals reading a cell can make', () => {
    expect(
      importPayloadOf(
        {
          fileName: 'catalogo.csv',
          key: 'k',
          rows: [row],
          problems: [],
          readable: [row, refused],
          unread: [
            { rowNumber: 3, code: 'importCellInvalid', column: 'unit' },
            { rowNumber: 5, code: 'importDuplicate', column: 'name' },
            { rowNumber: 1, code: 'importCellInvalid' },
          ],
        },
        'draft',
      ),
    ).toEqual({
      fileName: 'catalogo.csv',
      mode: 'draft',
      rows: [row, refused],
      unread: [{ rowNumber: 3, code: 'importCellInvalid', column: 'unit' }],
    });
  });

  it('sends the importable rows alone for a draft kept before either was', () => {
    expect(
      importPayloadOf(
        { fileName: 'a.csv', key: 'k', rows: [row], problems: [] },
        'publish',
      ),
    ).toEqual({ fileName: 'a.csv', mode: 'publish', rows: [row], unread: [] });
  });
});
