/**
 * What the receipt page is told a return request did, as a search param
 * (ADR 0090 §2). Each refusal is a code of the `errors` catalog, so the page
 * shows the service's own words for it; `failed` is anything else.
 */
export const ReturnRequestOutcomes = [
  'requested',
  'withdrawn',
  'orderNotReturnable',
  'returnWindowClosed',
  'returnInvalid',
  'returnRequestOpen',
  'returnRequestDecided',
  'failed',
] as const;

export type ReturnRequestOutcome = (typeof ReturnRequestOutcomes)[number];

/** Narrow a query param: the value decides a translation key. */
export const isReturnRequestOutcome = (
  value: unknown,
): value is ReturnRequestOutcome =>
  (ReturnRequestOutcomes as readonly unknown[]).includes(value);

const REFUSALS: ReadonlySet<string> = new Set(
  ReturnRequestOutcomes.filter(
    outcome =>
      outcome !== 'requested' &&
      outcome !== 'withdrawn' &&
      outcome !== 'failed',
  ),
);

/** Read order-service's answer to a request or a withdrawal. */
export const returnRequestOutcomeOf = (
  done: 'requested' | 'withdrawn',
  status: number | undefined,
  body: unknown,
): ReturnRequestOutcome => {
  if (status !== undefined && status >= 200 && status < 300) return done;
  const code =
    typeof body === 'object' && body !== null
      ? (body as { code?: unknown }).code
      : undefined;
  return typeof code === 'string' && REFUSALS.has(code)
    ? (code as ReturnRequestOutcome)
    : 'failed';
};
