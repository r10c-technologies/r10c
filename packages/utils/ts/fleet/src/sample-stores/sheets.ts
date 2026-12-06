import type { SeededVendor } from '../seeded-vendors.js';

/**
 * The demo's buyer (ADR 0095): a storefront customer of every sample store,
 * signed in through the identity provider as the seeded `user-7` and opened
 * as her own party (ADR 0093). Her NIT is illustrative and checksum-valid.
 */
export const DEMO_BUYER = {
  userId: 'user-7',
  partyId: 'party-user-7',
  name: 'Katherine Johnson',
  email: 'katherine@example.com',
  phone: '+50255557070',
  taxId: '44712030',
} as const;

/**
 * One customer row of a sample sheet, its cells as a vendor types them in the
 * Spanish template: the column keys are the customer import's own
 * (`CUSTOMER_IMPORT_COLUMNS`), so the business layer writes and reads it. A
 * balance's date is given in days before the day the sheet is written, so a
 * sheet written on any day still owes from long enough ago to be overdue.
 */
export interface SampleCustomerRow {
  readonly name: string;
  readonly taxIdType?: 'NIT' | 'CF';
  readonly taxId?: string;
  readonly phone?: string;
  readonly email?: string;
  /** Quetzales, as the cell reads: `3000.00`. */
  readonly creditLimit?: string;
  readonly openingBalance?: string;
  readonly openingDaysAgo?: number;
}

/** One price row: a customer by NIT, a product by SKU, its price as typed. */
export interface SamplePriceRow {
  readonly taxId: string;
  readonly sku: string;
  readonly price: string;
}

/**
 * Each sample store's book, as two sheets a vendor loads from: the customers
 * they already had, and the prices they agreed with them.
 *
 * ⚠️ **The customer sheet is loaded by `demo:stage`; the price sheet is left
 * for the demo to load live.** So a fresh lab shows a customer import already
 * done and an account already owing, and the price sheet is the one a
 * presenter uploads. A row naming a seeded customer's NIT (Constructora Sol)
 * updates that customer rather than creating one — and its opening balance is
 * the first movement on an account that has never moved, which is the only
 * way the ledger takes one (ADR 0088 §8).
 */
export const SAMPLE_SHEETS: Readonly<
  Record<
    SeededVendor['vertical'],
    {
      readonly customers: readonly SampleCustomerRow[];
      readonly prices: readonly SamplePriceRow[];
    }
  >
> = {
  hardware: {
    customers: [
      {
        name: 'Constructora Sol',
        taxIdType: 'NIT',
        taxId: '12345679',
        openingBalance: '1250.00',
        openingDaysAgo: 75,
      },
      {
        name: DEMO_BUYER.name,
        taxIdType: 'NIT',
        taxId: DEMO_BUYER.taxId,
        phone: '5555-7070',
        email: DEMO_BUYER.email,
        creditLimit: '3000.00',
      },
      {
        name: 'Taller Eléctrico Ramírez',
        taxIdType: 'NIT',
        taxId: '66509181',
        phone: '5555-0303',
        email: 'taller.ramirez@example.com',
        creditLimit: '2000.00',
      },
      { name: 'Don Beto', taxIdType: 'CF', phone: '5555-0404' },
    ],
    prices: [
      { taxId: DEMO_BUYER.taxId, sku: 'CABLE-THHN-12', price: '5.40' },
      { taxId: DEMO_BUYER.taxId, sku: 'TORNILLO-MADERA-8', price: '7.75' },
      { taxId: '66509181', sku: 'CABLE-THHN-14', price: '4.25' },
      { taxId: '66509181', sku: 'APAGADOR-SENCILLO', price: '11.50' },
    ],
  },
  'phone-accessories': {
    customers: [
      {
        name: DEMO_BUYER.name,
        taxIdType: 'NIT',
        taxId: DEMO_BUYER.taxId,
        phone: '5555-7070',
        email: DEMO_BUYER.email,
        creditLimit: '1500.00',
      },
      {
        name: 'Celulares Zona Uno',
        taxIdType: 'NIT',
        taxId: '33188424',
        phone: '5555-0505',
        email: 'compras@celulares-zona-uno.example.com',
        creditLimit: '4000.00',
        openingBalance: '600.00',
        openingDaysAgo: 20,
      },
    ],
    prices: [
      { taxId: '33188424', sku: 'VIDRIO-A15', price: '18.00' },
      { taxId: '33188424', sku: 'CARGADOR-USB-C-20W', price: '55.00' },
      { taxId: DEMO_BUYER.taxId, sku: 'FUNDA-SILICON-A15', price: '35.00' },
    ],
  },
  'shoemaking-supplies': {
    customers: [
      {
        name: DEMO_BUYER.name,
        taxIdType: 'NIT',
        taxId: DEMO_BUYER.taxId,
        phone: '5555-7070',
        email: DEMO_BUYER.email,
        creditLimit: '2500.00',
      },
      {
        name: 'Zapatería El Paso',
        taxIdType: 'NIT',
        taxId: '70922519',
        phone: '5555-0606',
        email: 'el.paso@example.com',
        creditLimit: '6000.00',
      },
    ],
    prices: [
      { taxId: '70922519', sku: 'CUERINA-NEGRA', price: '41.00' },
      { taxId: '70922519', sku: 'SUELA-HULE-CABALLERO', price: '28.00' },
      { taxId: DEMO_BUYER.taxId, sku: 'PEGAMENTO-CONTACTO', price: '60.00' },
    ],
  },
};

/** A date `days` before `today`, as the Spanish template writes it. */
export const sheetDateEs = (today: Date, days: number): string => {
  const at = new Date(today.getTime() - days * 86_400_000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${String(at.getUTCFullYear())}`;
};

/**
 * A sample customer sheet's rows as cells keyed by the import's columns, its
 * balances dated from `today` — what `sheetCsv` writes into the file a vendor
 * downloads and `readCustomerSheet` reads back.
 */
export const sampleCustomerCells = (
  rows: readonly SampleCustomerRow[],
  today: Date,
): readonly Readonly<Record<string, string>>[] =>
  rows.map(row => ({
    name: row.name,
    taxIdType: row.taxIdType ?? '',
    taxId: row.taxId ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    creditLimit: row.creditLimit ?? '',
    currency:
      row.creditLimit === undefined && row.openingBalance === undefined
        ? ''
        : 'GTQ',
    openingBalance: row.openingBalance ?? '',
    openingDate:
      row.openingDaysAgo === undefined
        ? ''
        : sheetDateEs(today, row.openingDaysAgo),
  }));
