'use client';

import { screenAddress } from '@entifix/authz';
import {
  type ReadSheet,
  type SheetImportCopyLeaf,
  SheetImportWizard,
} from '@entifix/next-shell';
import { Text, useTranslateKey } from '@entifix/react-controls';
import {
  CUSTOMER_IMPORT_LAYOUT,
  CUSTOMER_IMPORT_READ_REFUSALS,
  type CustomerImportColumn,
  type CustomerImportProblem,
  type CustomerImportRow,
  customerImportTemplateCsv,
  customerRowTaxId,
  type ImportCustomersPayload,
  readCustomerSheet,
  toCustomerRows,
} from '@r10c/business-ts-sales-management';

import {
  CUSTOMER_IMPORT_LIST_SURFACE,
  CUSTOMER_IMPORT_SURFACE,
} from '../sales-surfaces';
import { useSalesAdapters } from './sales-context';
import { sheetLocale } from './sheet-locale';

/** What a limit or a balance is in when its row names no currency. */
const DEFAULT_CURRENCY = 'GTQ';

const copy = (leaf: string) => `r10c:sales.customerImport.${leaf}`;

/**
 * Every leaf the sales catalog words for this flow. It asks no choice, so the
 * flow never asks for a choice's words.
 */
const customerCopy = (leaf: SheetImportCopyLeaf): string => copy(leaf);

/** The flow's workspace address, `wizard:customer-import`. */
export const CUSTOMER_IMPORT_ADDRESS = screenAddress({
  type: 'wizard',
  key: CUSTOMER_IMPORT_SURFACE.key,
});

/** What the file step keeps: the rows read, their problems, and the key. */
export type ReadCustomerSheet = ReadSheet<
  CustomerImportRow,
  CustomerImportColumn
>;

type UnreadRow = NonNullable<ImportCustomersPayload['unread']>[number];

/** A row that could not be read, as the import's body names it. */
const isUnreadRow = (
  problem: CustomerImportProblem,
): problem is CustomerImportProblem & UnreadRow =>
  problem.column !== undefined &&
  (CUSTOMER_IMPORT_READ_REFUSALS as readonly string[]).includes(problem.code);

/** The import's body for a read sheet: every row it held, read or not. */
export const customerImportPayloadOf = (
  sheet: ReadCustomerSheet,
): ImportCustomersPayload => ({
  fileName: sheet.fileName,
  rows: sheet.readable,
  unread: sheet.unread.filter(isUnreadRow),
});

/** The sheet's cells as customer rows, in the person's locale. */
export const interpretCustomerSheet = (
  table: readonly (readonly unknown[])[],
  locale: string,
) => {
  const parsed = readCustomerSheet(table);
  return {
    ...toCustomerRows(parsed.rows, {
      locale: sheetLocale(locale),
      defaultCurrency: DEFAULT_CURRENCY,
      today: new Date(),
    }),
    sheetProblems: parsed.problems,
  };
};

export interface CustomerImportWizardProps {
  /** A step the host opened at — a workspace tab's third address segment. */
  readonly step?: string;
  /** Where to go once the import answered; the route goes to its record. */
  readonly onFinished?: (result: { readonly id: string }) => void;
}

/**
 * Load a vendor's customers from a sheet (ADR 0088 §8) on entifix's sheet
 * import (entifix ADR 0037): which sheet, and a review of what will and will
 * not be imported, ending in one `import` verb carrying every row — never a
 * save per customer.
 */
export function CustomerImportWizard({
  step,
  onFinished,
}: CustomerImportWizardProps = {}) {
  const adapters = useSalesAdapters();
  return (
    <SheetImportWizard
      wizardKey={CUSTOMER_IMPORT_SURFACE.key}
      address={CUSTOMER_IMPORT_ADDRESS}
      layout={CUSTOMER_IMPORT_LAYOUT}
      copy={customerCopy}
      template={locale => customerImportTemplateCsv(sheetLocale(locale))}
      templateFileName={locale => `customers-template-${locale}.csv`}
      readTable={file => adapters.customerImport.readTable(file)}
      interpret={interpretCustomerSheet}
      payloadOf={customerImportPayloadOf}
      submit={(key, payload) => adapters.customerImport.submit(key, payload)}
      summary={sheet => <CustomerSummary sheet={sheet} />}
      recordHref={id => `${CUSTOMER_IMPORT_LIST_SURFACE.basePath}/${id}`}
      {...(step === undefined ? {} : { step })}
      {...(onFinished === undefined ? {} : { onFinished })}
    />
  );
}

/**
 * Which rows update a customer the browser cannot know: the service decides
 * by the customers the vendor holds. It can say how many may, and how many
 * bring what a customer already owes.
 */
function CustomerSummary({ sheet }: { readonly sheet: ReadCustomerSheet }) {
  const translateKey = useTranslateKey();
  const identified = sheet.rows.filter(
    row => customerRowTaxId(row) !== undefined,
  ).length;
  const owing = sheet.rows.filter(
    row => row.openingBalance !== undefined,
  ).length;
  return (
    <>
      {identified > 0 ? (
        <Text data-testid="customer-import-identified">
          {translateKey(copy('preview.identified'), { count: identified })}
        </Text>
      ) : null}
      {owing > 0 ? (
        <Text data-testid="customer-import-owing">
          {translateKey(copy('preview.owing'), { count: owing })}
        </Text>
      ) : null}
    </>
  );
}
