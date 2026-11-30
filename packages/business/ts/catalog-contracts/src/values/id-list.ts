/**
 * Reads a list of ids off a bus payload or a stored document.
 *
 * It **never rejects**, for the reason `readMedia` never does: a rejected
 * publication is poison. It keeps the non-empty strings, once each and in
 * order, and an empty result is **absent** rather than `[]` (ADR 0049).
 */
export const readIdList = (value: unknown): readonly string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  // `Array.from`, not a spread: SWC's loose mode miscompiles `[...new Set()]`.
  const ids = Array.from(
    new Set(
      value.filter(
        (entry): entry is string => typeof entry === 'string' && entry !== '',
      ),
    ),
  );
  return ids.length > 0 ? ids : undefined;
};
