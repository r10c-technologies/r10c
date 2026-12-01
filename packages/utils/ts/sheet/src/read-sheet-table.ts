import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/browser';

/**
 * A sheet's cells, row by row, as the file held them. A workbook's dates
 * arrive as `Date`s and everything else as text.
 */
export type SheetTable = readonly (readonly unknown[])[];

/** A `.xlsx` by its name or its type; anything else is read as text. */
const isWorkbook = (file: File) =>
  file.name.toLowerCase().endsWith('.xlsx') ||
  file.type ===
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The cells of a sheet a vendor picked in the browser — a catalog
 * (ADR 0084 §1) or a customer list (ADR 0088 §8). A workbook's numbers are
 * kept as the text the file holds, so `12.5` is never read back through a
 * float; a CSV's delimiter is sniffed, since a spreadsheet saved in a Spanish
 * locale writes `;`.
 *
 * One reader for every import, so the two libraries are chosen in one place
 * and a fix to how a sheet is read reaches every wizard that reads one.
 */
export const readSheetTable = async (file: File): Promise<SheetTable> => {
  if (isWorkbook(file)) return readSheet(file, { parseNumber: text => text });
  const parsed = Papa.parse<string[]>(await file.text(), {
    skipEmptyLines: 'greedy',
  });
  return parsed.data;
};
