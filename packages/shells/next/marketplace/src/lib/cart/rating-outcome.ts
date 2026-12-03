/**
 * What the receipt page is told a rating did, as a search param (ADR 0094).
 * Each refusal is a code of the `errors` catalog, so the page shows the
 * service's own words for it; `empty` is a form sent with no star chosen,
 * and `failed` is anything else.
 */
export const RatingOutcomes = [
  'rated',
  'empty',
  'orderNotRatable',
  'ratingLineUnknown',
  'failed',
] as const;

export type RatingOutcome = (typeof RatingOutcomes)[number];

/** Narrow a query param: the value decides a translation key. */
export const isRatingOutcome = (value: unknown): value is RatingOutcome =>
  (RatingOutcomes as readonly unknown[]).includes(value);

const REFUSALS: ReadonlySet<string> = new Set([
  'orderNotRatable',
  'ratingLineUnknown',
]);

/** Read order-service's answer to a rating. */
export const ratingOutcomeOf = (
  status: number | undefined,
  body: unknown,
): RatingOutcome => {
  if (status !== undefined && status >= 200 && status < 300) return 'rated';
  const code =
    typeof body === 'object' && body !== null
      ? (body as { code?: unknown }).code
      : undefined;
  return typeof code === 'string' && REFUSALS.has(code)
    ? (code as RatingOutcome)
    : 'failed';
};

/** The form field one line's stars are chosen in. */
export const starsField = (offeringId: string) => `stars:${offeringId}`;

/**
 * The lines the buyer chose stars for, read from the form: a field named by
 * {@link starsField} holding a whole number from one to five. Anything else
 * is left out, so a tampered value rates nothing rather than something
 * unmeant; the service still checks each line is the order's.
 */
export const ratedLinesOf = (
  formData: FormData,
): ReadonlyArray<{ readonly offeringId: string; readonly stars: number }> =>
  Array.from(formData.entries()).flatMap(([name, value]) => {
    if (!name.startsWith('stars:') || typeof value !== 'string') return [];
    const stars = Number(value);
    const offeringId = name.slice('stars:'.length);
    return offeringId !== '' &&
      Number.isInteger(stars) &&
      stars >= 1 &&
      stars <= 5
      ? [{ offeringId, stars }]
      : [];
  });
