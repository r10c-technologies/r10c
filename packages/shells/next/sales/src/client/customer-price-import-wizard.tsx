'use client';

import { screenAddress } from '@entifix/authz';
import {
  type ReadSheet,
  type SheetImportCopyLeaf,
  SheetImportWizard,
} from '@entifix/next-shell';
import { Text, useLocale, useTranslateKey } from '@entifix/react-controls';
import {
  CUSTOMER_PRICE_LAYOUT,
  type CustomerPriceColumn,
  customerPriceSheetCsv,
  type CustomerPriceSheetRow,
  type ImportCustomerPricesPayload,
  readCustomerPriceSheet,
  toCustomerPriceRows,
} from '@r10c/business-ts-sales-management';

import {
  CUSTOMER_IMPORT_LIST_SURFACE,
  CUSTOMER_PRICE_IMPORT_SURFACE,
} from '../sales-surfaces';
import { useSalesAdapters } from './sales-context';
import { sheetLocale } from './sheet-locale';

const copy = (leaf: string) => `r10c:sales.customerPriceImport.${leaf}`;

/**
 * Every leaf the sales catalog words for this flow. It asks no choice, so the
 * flow never asks for a choice's words.
 */
const priceCopy = (leaf: SheetImportCopyLeaf): string => copy(leaf);

/** The flow's workspace address, `wizard:customer-price-import`. */
export const CUSTOMER_PRICE_IMPORT_ADDRESS = screenAddress({
  type: 'wizard',
  key: CUSTOMER_PRICE_IMPORT_SURFACE.key,
});

/** What the file step keeps: the rows read, their problems, and the key. */
export type ReadCustomerPriceSheet = ReadSheet<
  CustomerPriceSheetRow,
  CustomerPriceColumn
>;

/** The import's body for a read sheet, in the locale its prices are written. */
export const customerPricePayloadOf =
  (locale: string) =>
  (sheet: ReadCustomerPriceSheet): ImportCustomerPricesPayload => ({
    fileName: sheet.fileName,
    locale: sheetLocale(locale),
    rows: sheet.readable,
    // A row reading could not name its cell, a customer or a product: the
    // only refusal the browser makes for the record to count.
    unread: sheet.unread.flatMap(({ rowNumber, code, column }) =>
      code === 'customerImportCellInvalid' && column !== undefined
        ? [{ rowNumber, code, column }]
        : [],
    ),
  });

/** The sheet's cells as price rows. */
export const interpretCustomerPriceSheet = (
  table: readonly (readonly unknown[])[],
) => {
  const parsed = readCustomerPriceSheet(table);
  return {
    ...toCustomerPriceRows(parsed.rows),
    sheetProblems: parsed.problems,
  };
};

export interface CustomerPriceImportWizardProps {
  /** A step the host opened at — a workspace tab's third address segment. */
  readonly step?: string;
  /** Where to go once the import answered; the route goes to its record. */
  readonly onFinished?: (result: { readonly id: string }) => void;
}

/**
 * Load customers' own prices from a sheet of `NIT | SKU | Precio` (ADR 0088
 * §10) on entifix's sheet import (entifix ADR 0037). Which customer and which
 * product a row names only the service can say, so the review counts what
 * each row asks, and the record says what became of it.
 */
export function CustomerPriceImportWizard({
  step,
  onFinished,
}: CustomerPriceImportWizardProps = {}) {
  const adapters = useSalesAdapters();
  const payloadOf = customerPricePayloadOf(useLocale());
  return (
    <SheetImportWizard
      wizardKey={CUSTOMER_PRICE_IMPORT_SURFACE.key}
      address={CUSTOMER_PRICE_IMPORT_ADDRESS}
      layout={CUSTOMER_PRICE_LAYOUT}
      copy={priceCopy}
      template={locale => customerPriceSheetCsv(sheetLocale(locale), [])}
      templateFileName={locale => `customer-prices-template-${locale}.csv`}
      readTable={file => adapters.customerImport.readTable(file)}
      interpret={interpretCustomerPriceSheet}
      payloadOf={payloadOf}
      submit={(key, payload) =>
        adapters.customerImport.submitPrices(key, payload)
      }
      summary={sheet => <PriceSummary sheet={sheet} />}
      recordHref={id => `${CUSTOMER_IMPORT_LIST_SURFACE.basePath}/${id}`}
      {...(step === undefined ? {} : { step })}
      {...(onFinished === undefined ? {} : { onFinished })}
    />
  );
}

/** How many rows set a price and how many take one off. */
function PriceSummary({ sheet }: { readonly sheet: ReadCustomerPriceSheet }) {
  const translateKey = useTranslateKey();
  const removing = sheet.rows.filter(row => row.price === undefined).length;
  const setting = sheet.rows.length - removing;
  return (
    <>
      {setting > 0 ? (
        <Text data-testid="customer-price-import-setting">
          {translateKey(copy('preview.setting'), { count: setting })}
        </Text>
      ) : null}
      {removing > 0 ? (
        <Text data-testid="customer-price-import-removing">
          {translateKey(copy('preview.removing'), { count: removing })}
        </Text>
      ) : null}
    </>
  );
}
