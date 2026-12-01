import { serializeEntity } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { CustomerImport, CustomerImportRejectionRow } from './index.js';

describe('a customer import record', () => {
  it('holds what became of a sheet', () => {
    const at = new Date('2026-11-30T10:00:00Z');
    const record: CustomerImport = Object.assign(
      new CustomerImport('clientes.xlsx'),
      {
        id: 'imp-1',
        status: 'partial',
        importedAt: at,
        rowCount: 3,
        createdCount: 1,
        updatedCount: 1,
        rejectedCount: 1,
        rejections: [
          new CustomerImportRejectionRow(4, 'invalidTaxId', 'taxId'),
        ],
      },
    );
    record.fileName = 'otro.csv';
    record.rejections = undefined;
    expect(record.rejections).toBeUndefined();
    record.rejections = [
      new CustomerImportRejectionRow(4, 'invalidTaxId', 'taxId'),
    ];

    expect(record).toMatchObject({
      id: 'imp-1',
      fileName: 'otro.csv',
      status: 'partial',
      importedAt: at,
      rowCount: 3,
      createdCount: 1,
      updatedCount: 1,
      rejectedCount: 1,
    });
    // Serialized as a composition of plain rows, through its child type.
    expect(serializeEntity(CustomerImport, record)).toMatchObject({
      rejections: [{ rowNumber: 4, code: 'invalidTaxId', column: 'taxId' }],
    });
    expect(record.rejections?.[0]).toMatchObject({
      rowNumber: 4,
      code: 'invalidTaxId',
      column: 'taxId',
    });
    expect(new CustomerImport()).toMatchObject({
      fileName: '',
      status: 'completed',
      rowCount: 0,
    });
  });

  it('holds one refused row, a value with no id', () => {
    const row = new CustomerImportRejectionRow();
    expect(row).toMatchObject({ rowNumber: 0, code: '' });
    row.rowNumber = 7;
    row.code = 'customerImportDuplicate';
    row.column = 'name';
    expect([row.rowNumber, row.code, row.column]).toEqual([
      7,
      'customerImportDuplicate',
      'name',
    ]);
  });
});
