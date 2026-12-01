'use client';

import { screenAddress } from '@entifix/authz';
import {
  assertWizardDefinition,
  readStepDraft,
  type WizardDefinition,
} from '@entifix/core';
import {
  useFollowWizardStepUrl,
  useLocaleHref,
  useWizardDraft,
  useWizardStepUrl,
} from '@entifix/next-shell';
import {
  Alert,
  ButtonLink,
  Card,
  Cluster,
  Stack,
  Text,
  useLocale,
  useTranslateKey,
  Wizard,
} from '@entifix/react-controls';
import { TextInput } from '@entifix/react-controls/primitives';
import { useWizard } from '@entifix/react-integration';
import {
  CUSTOMER_IMPORT_HEADERS,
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
import { useRouter } from 'next/navigation';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';

import {
  CUSTOMER_IMPORT_LIST_SURFACE,
  CUSTOMER_IMPORT_SURFACE,
} from '../sales-surfaces';
import { useSalesAdapters } from './sales-context';

/** What a limit or a balance is in when its row names no currency. */
const DEFAULT_CURRENCY = 'GTQ';

const copy = (leaf: string) => `r10c:sales.customerImport.${leaf}`;

/** The flow's workspace address, `wizard:customer-import`. */
export const CUSTOMER_IMPORT_ADDRESS = screenAddress({
  type: 'wizard',
  key: CUSTOMER_IMPORT_SURFACE.key,
});

/**
 * Load a vendor's customers from a sheet (ADR 0088 §8): which sheet, and a
 * review of what will and will not be imported. It ends in one `import` verb
 * carrying every row — never a save per customer.
 *
 * **The sheet is parsed here and never uploaded.** What the wizard keeps in
 * its draft is the rows it read (JSON, ADR 0032) and the import's key, so a
 * refreshed tab resumes the review and a resubmit after a lost answer resumes
 * the import rather than doubling an opening balance.
 */
export const CUSTOMER_IMPORT_WIZARD: WizardDefinition = {
  key: CUSTOMER_IMPORT_SURFACE.key,
  steps: [
    {
      id: 'file',
      kind: 'form',
      labelKey: copy('steps.file'),
      to: ['preview'],
    },
    {
      id: 'preview',
      kind: 'summary',
      labelKey: copy('steps.preview'),
      to: [],
    },
  ],
};

assertWizardDefinition(CUSTOMER_IMPORT_WIZARD);

const STEP_LABEL_KEYS: Record<string, string> = Object.fromEntries(
  CUSTOMER_IMPORT_WIZARD.steps.map(step => [step.id, step.labelKey]),
);

/** What the file step keeps: the rows read, their problems, and the key. */
export interface ReadCustomerSheet {
  readonly fileName: string;
  readonly key: string;
  /** The rows that can be imported. */
  readonly rows: readonly CustomerImportRow[];
  readonly problems: readonly CustomerImportProblem[];
  /** Every row read, for the service to check again. */
  readonly readable: readonly CustomerImportRow[];
  /** The rows that could not be read, for the record to count. */
  readonly unread: readonly CustomerImportProblem[];
}

/** Before a sheet was read: no file, no rows. */
const NO_SHEET: ReadCustomerSheet = {
  fileName: '',
  key: '',
  rows: [],
  problems: [],
  readable: [],
  unread: [],
};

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

/** The file step's answer, or {@link NO_SHEET} before a sheet was read. */
export const readCustomerSheetOf = (
  values: Readonly<Record<string, unknown>>,
): ReadCustomerSheet =>
  typeof values['fileName'] === 'string' &&
  typeof values['key'] === 'string' &&
  Array.isArray(values['readable'])
    ? (values as unknown as ReadCustomerSheet)
    : NO_SHEET;

/** A sheet that can be imported: no problem with the sheet as a whole, and a row. */
export const isCustomerSheetImportable = (sheet: ReadCustomerSheet): boolean =>
  sheet.rows.length > 0 &&
  sheet.problems.every(problem => problem.rowNumber > 1);

/** A problem's column as the sheet's header names it; nothing for the sheet. */
export const customerColumnLabel = (
  headers: Readonly<Record<CustomerImportColumn, string>>,
  column: CustomerImportColumn | undefined,
): string => (column === undefined ? '' : headers[column]);

/** The locale a sheet's headers and template are written in. */
export const sheetLocaleOf = (locale: string): 'es' | 'en' =>
  locale === 'en' ? 'en' : 'es';

export interface CustomerImportWizardProps {
  /** A step the host opened at — a workspace tab's third address segment. */
  readonly step?: string;
  /** Where to go once the import answered; the route goes to its record. */
  readonly onFinished?: (result: { readonly id: string }) => void;
}

export function CustomerImportWizard({
  step,
  onFinished,
}: CustomerImportWizardProps = {}) {
  const translateKey = useTranslateKey();
  const adapters = useSalesAdapters();
  const router = useRouter();
  const withLocale = useLocaleHref();

  const draft = useWizardDraft(CUSTOMER_IMPORT_ADDRESS);
  const writeStep = useWizardStepUrl();
  const wizard = useWizard({
    definition: CUSTOMER_IMPORT_WIZARD,
    draft,
    onStepChange: writeStep,
  });
  useFollowWizardStepUrl({
    activeStep: wizard.activeStep,
    entryStep: CUSTOMER_IMPORT_WIZARD.steps[0].id,
    goTo: wizard.goTo,
  });

  const opened = useRef(false);
  const goTo = wizard.goTo;
  useEffect(() => {
    if (opened.current || step === undefined) return;
    opened.current = true;
    goTo(step);
  }, [step, goTo]);

  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [blocked, setBlocked] = useState(false);

  const sheet = readCustomerSheetOf(readStepDraft(wizard.state, 'file'));

  const advance = () => {
    if (wizard.activeStep === 'file' && !isCustomerSheetImportable(sheet)) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    wizard.next();
  };

  const finish = async () => {
    setSubmitting(true);
    setFailure(undefined);
    const outcome = await adapters.customerImport.submit(
      sheet.key,
      customerImportPayloadOf(sheet),
    );
    setSubmitting(false);
    if (!outcome.ok) {
      setFailure(outcome.code);
      return;
    }
    // Answered means committed: every row its own unit, the record last.
    draft.clear();
    if (onFinished !== undefined) {
      onFinished({ id: outcome.id });
      return;
    }
    router.push(
      withLocale(`${CUSTOMER_IMPORT_LIST_SURFACE.basePath}/${outcome.id}`),
    );
  };

  return (
    <Wizard
      steps={wizard.steps.map(({ id, status }) => ({
        id,
        label: translateKey(STEP_LABEL_KEYS[id]),
        status,
      }))}
      activeStep={wizard.activeStep}
      title={translateKey(STEP_LABEL_KEYS[wizard.activeStep])}
      canFinish={wizard.canFinish}
      isSubmitting={submitting}
      onNext={advance}
      onFinish={() => void finish()}
      onPrevious={
        wizard.state.history.length > 0 ? () => wizard.previous() : undefined
      }
      onStepChange={stepId => wizard.goTo(stepId)}
    >
      {wizard.activeStep === 'file' ? (
        <FileStep
          sheet={sheet}
          blocked={blocked}
          keep={read => {
            setBlocked(false);
            wizard.setStepValue('file', {
              kind: 'form',
              values: read as unknown as Record<string, never>,
            });
          }}
        />
      ) : (
        <PreviewStep sheet={sheet} failure={failure} />
      )}
    </Wizard>
  );
}

function FileStep({
  sheet,
  blocked,
  keep,
}: {
  readonly sheet: ReadCustomerSheet;
  readonly blocked: boolean;
  readonly keep: (sheet: ReadCustomerSheet) => void;
}) {
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const adapters = useSalesAdapters();
  const [reading, setReading] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const templateLocale = sheetLocaleOf(locale);
  const headers = CUSTOMER_IMPORT_HEADERS[templateLocale];
  // What keeps the sheet as a whole from being read: a header the template
  // does not have, the name column missing, or no rows at all.
  const sheetProblems = sheet.problems.filter(
    problem => problem.rowNumber === 1,
  );

  const read = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    setReading(true);
    setUnreadable(false);
    try {
      const table = await adapters.customerImport.readTable(file);
      const parsed = readCustomerSheet(table);
      const { rows, problems, readable, unread } = toCustomerRows(parsed.rows, {
        locale,
        defaultCurrency: DEFAULT_CURRENCY,
        today: new Date(),
      });
      keep({
        fileName: file.name,
        // A new sheet is a new import: a fresh key, so it never replays the
        // answer an earlier sheet got.
        key: globalThis.crypto.randomUUID(),
        rows,
        problems: [...parsed.problems, ...problems],
        readable,
        unread,
      });
    } catch {
      setUnreadable(true);
    } finally {
      setReading(false);
    }
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(
    customerImportTemplateCsv(templateLocale),
  )}`;

  return (
    <Card>
      <Stack gap="s">
        <Text>{translateKey(copy('file.prompt'))}</Text>
        <Cluster gap="xs">
          <ButtonLink
            variant="secondary"
            size="sm"
            href={template}
            download={`customers-template-${templateLocale}.csv`}
          >
            {translateKey(copy('file.template'))}
          </ButtonLink>
        </Cluster>
        <Stack gap="2xs">
          <label
            htmlFor="customer-import-file"
            className="text-step--1 font-semibold"
          >
            {translateKey(copy('file.label'))}
          </label>
          <TextInput
            id="customer-import-file"
            name="sheet"
            type="file"
            accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="w-full min-w-0"
            onChange={event => void read(event)}
          />
        </Stack>
        <div aria-live="polite">
          {reading ? <Text>{translateKey(copy('file.reading'))}</Text> : null}
          {sheet.fileName !== '' && !reading ? (
            <Text data-testid="customer-import-read">
              {translateKey(copy('file.read'), {
                file: sheet.fileName,
                ready: sheet.rows.length,
                rejected: sheet.problems.length,
              })}
            </Text>
          ) : null}
        </div>
        {unreadable ? (
          <Alert tone="danger">{translateKey(copy('file.unreadable'))}</Alert>
        ) : null}
        {sheetProblems.length > 0 ? (
          <Alert tone="danger" data-testid="customer-import-sheet-problems">
            <ul>
              {sheetProblems.map(problem => (
                <li key={`${problem.code}-${String(problem.column)}`}>
                  {translateKey(`errors:${problem.code}`)}{' '}
                  {customerColumnLabel(headers, problem.column)}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {blocked ? (
          <Alert tone="warning">{translateKey(copy('file.required'))}</Alert>
        ) : null}
      </Stack>
    </Card>
  );
}

function PreviewStep({
  sheet,
  failure,
}: {
  readonly sheet: ReadCustomerSheet;
  readonly failure: string | undefined;
}) {
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const headers = CUSTOMER_IMPORT_HEADERS[sheetLocaleOf(locale)];
  const { problems } = sheet;
  // Which rows update a customer the browser cannot know: the service decides
  // by the customers the vendor holds. It can say how many may.
  const identified = sheet.rows.filter(
    row => customerRowTaxId(row) !== undefined,
  ).length;
  const owing = sheet.rows.filter(
    row => row.openingBalance !== undefined,
  ).length;

  return (
    <Card>
      <Stack gap="s">
        <Text>{translateKey(copy('preview.prompt'))}</Text>
        <Text weight="medium" data-testid="customer-import-ready">
          {translateKey(copy('preview.ready'), { count: sheet.rows.length })}
        </Text>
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
        {problems.length > 0 ? (
          <Stack gap="2xs">
            <Text weight="medium" data-testid="customer-import-rejected">
              {translateKey(copy('preview.rejected'), {
                count: problems.length,
              })}
            </Text>
            <div className="overflow-x-auto">
              <table className="text-step--1 w-full">
                <thead>
                  <tr>
                    <th scope="col" className="text-left">
                      {translateKey(copy('preview.row'))}
                    </th>
                    <th scope="col" className="text-left">
                      {translateKey(copy('preview.column'))}
                    </th>
                    <th scope="col" className="text-left">
                      {translateKey(copy('preview.reason'))}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map(problem => (
                    <tr
                      key={`${String(problem.rowNumber)}-${problem.code}-${String(problem.column)}`}
                    >
                      <td>{problem.rowNumber}</td>
                      <td>{customerColumnLabel(headers, problem.column)}</td>
                      <td>{translateKey(`errors:${problem.code}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Stack>
        ) : null}
        {failure === undefined ? null : (
          <Alert tone="danger" data-testid="customer-import-failed">
            {translateKey(copy('preview.failed'))}{' '}
            {translateKey(`errors:${failure}`)}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
