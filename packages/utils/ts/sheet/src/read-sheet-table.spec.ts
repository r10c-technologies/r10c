import { describe, expect, it, vi } from 'vitest';

import { readSheetTable } from './read-sheet-table.js';

vi.mock('read-excel-file/browser', () => ({
  readSheet: vi.fn(
    (_file: File, options: { parseNumber: (text: string) => unknown }) =>
      Promise.resolve([
        ['Nombre', 'Precio'],
        ['Tornillo', options.parseNumber('1.5')],
      ]),
  ),
}));

describe('reading a sheet', () => {
  it('reads a CSV in either delimiter, dropping empty lines', async () => {
    const comma = await readSheetTable(
      new File(['Nombre,Precio\nTornillo,1.50\n\n'], 'a.csv'),
    );
    const semicolon = await readSheetTable(
      new File(['Nombre;Precio\nClavo;"0,25"\n'], 'b.csv', {
        type: 'text/csv',
      }),
    );

    expect(comma).toEqual([
      ['Nombre', 'Precio'],
      ['Tornillo', '1.50'],
    ]);
    expect(semicolon).toEqual([
      ['Nombre', 'Precio'],
      ['Clavo', '0,25'],
    ]);
  });

  it('reads a workbook by name or by type, keeping its numbers as text', async () => {
    const named = await readSheetTable(new File(['x'], 'catalogo.XLSX'));
    const typed = await readSheetTable(
      new File(['x'], 'catalogo', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );

    expect(named).toEqual([
      ['Nombre', 'Precio'],
      ['Tornillo', '1.5'],
    ]);
    expect(typed).toEqual(named);
  });
});
