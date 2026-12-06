import { sheetCsv } from '@entifix/core';
import { type DocsSource, referenceSource } from '@entifix/docs-engine';
import {
  CUSTOMER_IMPORT_LAYOUT,
  CUSTOMER_PRICE_LAYOUT,
} from '@r10c/business-ts-sales-management';
import {
  CAPABILITIES,
  DEMO_SCRIPTS,
  type DemoStep,
  type Vertical,
  VERTICALS,
} from '@r10c/capabilities';
import { SAMPLE_SHEETS, sampleCustomerCells } from '@r10c/utils-ts-fleet';

import { screenName } from './audiences';
import { docsCopy, type SiteLocale } from './copy';
import { href, link, page, section, table } from './markdown';
import { capabilityHref, capabilityTitle } from './use-cases';

export const DEMO_FOLDER = 'demo';

/** Where a sample sheet is served: `/samples/hardware-clientes.csv`. */
export const SAMPLE_SHEET_PATH = '/samples/';

export const SAMPLE_SHEETS_KINDS = ['clientes', 'precios'] as const;
export type SampleSheetKind = (typeof SAMPLE_SHEETS_KINDS)[number];

export const sampleSheetFile = (vertical: Vertical, kind: SampleSheetKind) =>
  `${vertical}-${kind}.csv`;

/**
 * A sample sheet as a vendor downloads it: written by the same layouts the
 * import wizards read (`sheetCsv`), in the Spanish template, its balances
 * dated from `today` — so every sheet the site serves loads.
 */
export const sampleSheetCsv = (
  vertical: Vertical,
  kind: SampleSheetKind,
  today: Date,
): string => {
  const book = SAMPLE_SHEETS[vertical];
  return kind === 'clientes'
    ? sheetCsv(
        CUSTOMER_IMPORT_LAYOUT,
        'es',
        sampleCustomerCells(book.customers, today),
      )
    : sheetCsv(CUSTOMER_PRICE_LAYOUT, 'es', book.prices);
};

const stepRow = (locale: SiteLocale, step: DemoStep, at: number) => {
  const words = docsCopy(locale).demo;
  const capability = CAPABILITIES.find(entry => entry.id === step.capability);
  return [
    `${String(at + 1)}. ${(words.steps as Readonly<Record<string, string>>)[step.key] ?? step.key}`,
    words.personas[step.persona],
    screenName(locale, step.screen),
    words.moments[step.moment],
    capability === undefined
      ? words.receiptOnly
      : link(
          capabilityTitle(locale, capability),
          capabilityHref(locale, capability),
        ),
  ];
};

/**
 * The demo script, one page per vertical (ADR 0095), rendered from
 * `DEMO_SCRIPTS` — the register the live walk clicks through — so the page a
 * presenter reads is the one the build proved.
 */
export const demoSource = (locale: SiteLocale): DocsSource => {
  const words = docsCopy(locale).demo;
  const verticals = docsCopy(locale).verticals;
  return referenceSource(DEMO_FOLDER, words.title, () => [
    {
      path: [],
      title: words.title,
      description: words.description,
      file: 'tools/capabilities/src/demo-scripts.ts',
      markdown: page(
        words.stage,
        VERTICALS.map(
          vertical =>
            `- ${link(verticals[vertical], href(locale, DEMO_FOLDER, vertical))}`,
        ).join('\n'),
      ),
    },
    ...VERTICALS.map(vertical => ({
      path: [vertical],
      title: `${words.title} · ${verticals[vertical]}`,
      description: words.description,
      file: 'tools/capabilities/src/demo-scripts.ts',
      markdown: page(
        words.stage,
        table(
          [
            words.step,
            words.who,
            words.screen,
            words.startsFrom,
            words.useCase,
          ],
          DEMO_SCRIPTS[vertical].map((step, at) => stepRow(locale, step, at)),
        ),
        section(
          words.sheets,
          [
            words.sheetsIntro,
            '',
            `- ${link(words.customersSheet, `${SAMPLE_SHEET_PATH}${sampleSheetFile(vertical, 'clientes')}`)}`,
            `- ${link(words.pricesSheet, `${SAMPLE_SHEET_PATH}${sampleSheetFile(vertical, 'precios')}`)}`,
          ].join('\n'),
        ),
      ),
    })),
  ]);
};
