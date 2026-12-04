import { describe, expect, it } from 'vitest';

import {
  CustomerImportCellInvalid,
  CustomerImportColumnMissing,
  CustomerImportColumnUnknown,
  CustomerImportDuplicate,
  CustomerImportEmpty,
  CustomerImportTooLarge,
  CustomerOpeningAfterMovements,
  CustomerPriceCustomerUnknown,
  CustomerPriceNotListed,
} from './customer-import-failures.js';

describe('the customer import refusals', () => {
  it('say what was refused, under the codes the errors catalog keys', () => {
    const refusals = [
      new CustomerImportColumnUnknown({ rowNumber: 1 }),
      new CustomerImportColumnMissing({ rowNumber: 1, column: 'name' }),
      new CustomerImportCellInvalid({ rowNumber: 3, column: 'email' }),
      new CustomerImportDuplicate({ rowNumber: 4, column: 'taxId' }),
      new CustomerImportEmpty({ rowNumber: 1 }),
      new CustomerImportTooLarge({ rows: 600, max: 500 }),
      new CustomerOpeningAfterMovements({ rowNumber: 5 }),
      new CustomerPriceCustomerUnknown({ rowNumber: 6, column: 'taxId' }),
      new CustomerPriceNotListed({ rowNumber: 7, column: 'price' }),
    ];

    expect(refusals.map(refusal => refusal.code)).toEqual([
      'customerImportColumnUnknown',
      'customerImportColumnMissing',
      'customerImportCellInvalid',
      'customerImportDuplicate',
      'customerImportEmpty',
      'customerImportTooLarge',
      'customerOpeningAfterMovements',
      'customerPriceCustomerUnknown',
      'customerPriceNotListed',
    ]);
    expect(refusals.map(refusal => refusal.message)).toEqual([
      'the sheet has a column the customer template does not',
      "the sheet has no 'name' column",
      "row 3: 'email' cannot be read",
      'row 4: another customer already has this taxId',
      'the sheet has no customers',
      'an import takes at most 500 customers; this one has 600',
      "row 5: an opening balance is only an account's first movement",
      'row 6: no customer has this NIT or CUI',
      'row 7: the customer has no price for this product',
    ]);
  });
});
