'use client';

import {
  type ReadSheet,
  type SheetImportChoice,
  type SheetImportCopyLeaf,
  SheetImportWizard,
} from '@entifix/next-shell';
import { Text, useTranslateKey } from '@entifix/react-controls';
import {
  type CatalogImportMode,
  IMPORT_CELL_INVALID,
  IMPORT_LAYOUT,
  IMPORT_READ_REFUSALS,
  type ImportCatalogPayload,
  type ImportColumn,
  type ImportProblem,
  type ImportReferences,
  type ImportRow,
  importTemplateCsv,
  readImportSheet,
  toImportRows,
} from '@r10c/business-ts-product-configuration-management';
import { SaleUnits } from '@r10c/business-ts-sales-vocabulary';

import { CATALOG_IMPORT_LIST_SURFACE } from '../catalog-surfaces';
import { CATALOG_IMPORT_SURFACE, wizardAddress } from '../wizard-surfaces';
import { useMarketplaceAdminAdapters } from './marketplace-admin-context';

/** What every sheet's price is in when its row names no currency. */
const DEFAULT_CURRENCY = 'GTQ';

const copy = (leaf: string) =>
  `r10c:marketplaceAdmin.wizard.catalogImport.${leaf}`;

/** The locales the sheet is written in; any other reads as Spanish. */
const sheetLocale = (locale: string): 'es' | 'en' =>
  locale === 'en' ? 'en' : 'es';

/** The catalog's words for this flow, its question named `mode`. */
const catalogCopy = (leaf: SheetImportCopyLeaf): string =>
  leaf === 'steps.choice'
    ? copy('steps.mode')
    : leaf === 'choice.question'
      ? copy('mode.question')
      : copy(leaf);

/** How the products should be left: drafts to review, or on sale (§4). */
export const CATALOG_IMPORT_MODE: SheetImportChoice = {
  id: 'mode',
  options: ['draft', 'publish'],
  initial: 'draft',
};

const modeCopy = (option: string) => ({
  label: copy(`mode.${option}`),
  hint: copy(`mode.${option}Hint`),
});

/** What the file step keeps: the rows read, their problems, and the key. */
export type ReadCatalogSheet = ReadSheet<ImportRow, ImportColumn>;

type UnreadRow = NonNullable<ImportCatalogPayload['unread']>[number];

/** A row that could not be read, as the import's body names it. */
const isUnreadRow = (
  problem: ImportProblem,
): problem is ImportProblem & UnreadRow =>
  problem.column !== undefined &&
  (IMPORT_READ_REFUSALS as readonly string[]).includes(problem.code);

/** The mode taken, or the flow's own when none was. */
const modeOf = (mode: string | undefined): CatalogImportMode =>
  (mode ?? CATALOG_IMPORT_MODE.initial) as CatalogImportMode;

/** The import's body for a read sheet: every row it held, read or not. */
export const importPayloadOf = (
  sheet: ReadCatalogSheet,
  mode: string | undefined,
): ImportCatalogPayload => ({
  fileName: sheet.fileName,
  mode: modeOf(mode),
  rows: sheet.readable,
  unread: sheet.unread.filter(isUnreadRow),
});

/** The sheet's cells as catalog rows, its names resolved by `references`. */
export const interpretCatalogSheet = (
  table: readonly (readonly unknown[])[],
  locale: string,
  references: ImportReferences,
) => {
  const parsed = readImportSheet(table);
  return {
    ...toImportRows(parsed.rows, references, {
      locale: sheetLocale(locale),
      defaultCurrency: DEFAULT_CURRENCY,
    }),
    sheetProblems: parsed.problems,
  };
};

/** A unit is read only as one of its codes: name them (#786). */
const unitNote = (problem: ImportProblem) =>
  problem.column === 'unit' && problem.code === IMPORT_CELL_INVALID ? (
    <ValidUnits />
  ) : null;

export interface CatalogImportWizardProps {
  /** A step the host opened at — a workspace tab's third address segment. */
  readonly step?: string;
  /** Where to go once the import answered; the route goes to its record. */
  readonly onFinished?: (result: { readonly id: string }) => void;
}

/**
 * Load a catalog from a sheet (ADR 0084) on entifix's sheet import (entifix
 * ADR 0037): how the products should be left, which sheet, and a review of
 * what will and will not be imported, ending in one `import` verb carrying
 * every row — never a save per product.
 */
export function CatalogImportWizard({
  step,
  onFinished,
}: CatalogImportWizardProps = {}) {
  const adapters = useMarketplaceAdminAdapters();
  return (
    <SheetImportWizard
      wizardKey={CATALOG_IMPORT_SURFACE.key}
      address={wizardAddress(CATALOG_IMPORT_SURFACE)}
      layout={IMPORT_LAYOUT}
      copy={catalogCopy}
      choice={CATALOG_IMPORT_MODE}
      optionCopy={modeCopy}
      template={locale => importTemplateCsv(sheetLocale(locale))}
      templateFileName={locale => `catalog-template-${locale}.csv`}
      readTable={file => adapters.catalogImport.readTable(file)}
      interpret={async (table, locale) =>
        interpretCatalogSheet(
          table,
          locale,
          await adapters.catalogImport.references(locale),
        )
      }
      payloadOf={importPayloadOf}
      submit={(key, payload) => adapters.catalogImport.submit(key, payload)}
      summary={(sheet, mode) => (
        <CatalogSummary sheet={sheet} mode={modeOf(mode)} />
      )}
      problemNote={unitNote}
      recordHref={id => `${CATALOG_IMPORT_LIST_SURFACE.basePath}/${id}`}
      {...(step === undefined ? {} : { step })}
      {...(onFinished === undefined ? {} : { onFinished })}
    />
  );
}

function ValidUnits() {
  const translateKey = useTranslateKey();
  return (
    <>{translateKey(copy('validUnits'), { units: SaleUnits.join(', ') })}</>
  );
}

/**
 * How the rows will be left, and which of them update a product or name
 * another — what the browser can count; the service decides the rest.
 */
function CatalogSummary({
  sheet,
  mode,
}: {
  readonly sheet: ReadCatalogSheet;
  readonly mode: CatalogImportMode;
}) {
  const translateKey = useTranslateKey();
  const coded = sheet.rows.filter(row => row.sku !== undefined).length;
  // Rows naming another product by its SKU (ADR 0084 §9): the service
  // resolves each against the catalog and the rows before it.
  const linked = sheet.rows.filter(
    row =>
      row.variantOf !== undefined ||
      row.kit !== undefined ||
      row.suggests !== undefined,
  ).length;
  return (
    <>
      <Text data-testid="catalog-import-mode">
        {translateKey(copy('preview.mode'), {
          mode: translateKey(`entity:catalog-import.values.mode.${mode}`),
        })}
      </Text>
      {coded > 0 ? (
        <Text data-testid="catalog-import-coded">
          {translateKey(copy('preview.coded'), { count: coded })}
        </Text>
      ) : null}
      {linked > 0 ? (
        <Text data-testid="catalog-import-linked">
          {translateKey(copy('preview.linked'), { count: linked })}
        </Text>
      ) : null}
    </>
  );
}
