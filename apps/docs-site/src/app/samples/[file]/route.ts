import { VERTICALS } from '@r10c/capabilities';

import {
  SAMPLE_SHEETS_KINDS,
  sampleSheetCsv,
  sampleSheetFile,
} from '../../../content/demo';

/**
 * The demo's sample sheets (ADR 0095), written at export into
 * `out/samples/`: one customer sheet and one price sheet per vertical, by the
 * layouts the import wizards read.
 */
export const dynamic = 'force-static';

const FILES = new Map(
  VERTICALS.flatMap(vertical =>
    SAMPLE_SHEETS_KINDS.map(
      kind => [sampleSheetFile(vertical, kind), { vertical, kind }] as const,
    ),
  ),
);

export const generateStaticParams = () =>
  [...FILES.keys()].map(file => ({ file }));

export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) => {
  const sheet = FILES.get((await params).file);
  if (sheet === undefined) return new Response(null, { status: 404 });
  return new Response(sampleSheetCsv(sheet.vertical, sheet.kind, new Date()), {
    headers: { 'content-type': 'text/csv; charset=utf-8' },
  });
};
