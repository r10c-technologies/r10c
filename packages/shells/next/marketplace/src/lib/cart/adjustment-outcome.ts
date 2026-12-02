/**
 * What the receipt page is told a buyer's answer to an adjustment did, as a
 * search param (ADR 0092 §3). A refusal is a code of the `errors` catalog, so
 * the page shows the service's own words for it; `failed` is anything else.
 */
export const AdjustmentOutcomes = [
  'accepted',
  'rejected',
  'noAdjustmentProposed',
  'failed',
] as const;

export type AdjustmentOutcome = (typeof AdjustmentOutcomes)[number];

/** Narrow a query param: the value decides a translation key. */
export const isAdjustmentOutcome = (
  value: unknown,
): value is AdjustmentOutcome =>
  (AdjustmentOutcomes as readonly unknown[]).includes(value);

/** Read order-service's answer to an acceptance or a rejection. */
export const adjustmentOutcomeOf = (
  done: 'accepted' | 'rejected',
  status: number | undefined,
  body: unknown,
): AdjustmentOutcome => {
  if (status !== undefined && status >= 200 && status < 300) return done;
  const code =
    typeof body === 'object' && body !== null
      ? (body as { code?: unknown }).code
      : undefined;
  return code === 'noAdjustmentProposed' ? code : 'failed';
};
