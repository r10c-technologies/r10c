/**
 * Which sheet an import loaded (ADR 0088 §8, §10): customers with their
 * credit and what each owed, or customers' own prices by SKU. One record for
 * both, since each is the account of what a sheet did to the vendor's
 * customers.
 */
export const CustomerImportSheets = ['customers', 'prices'] as const;

export type CustomerImportSheet = (typeof CustomerImportSheets)[number];
