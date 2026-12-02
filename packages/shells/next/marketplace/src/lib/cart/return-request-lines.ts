import { isLocale } from '@entifix/core';
import { isSaleUnit, parseQuantity } from '@r10c/business-ts-sales-vocabulary';

/**
 * The lines a request form posted: `qty-<index>` in the line's own unit,
 * named by `unit-<index>`. Blank and zero lines are not asked for;
 * `undefined` when any line cannot be read, so the form is refused rather
 * than guessed at.
 */
export const requestedLinesOf = (
  formData: FormData,
  locale: string,
): { itemIndex: number; quantity: number }[] | undefined => {
  const language = isLocale(locale) ? locale : 'es';
  const lines: { itemIndex: number; quantity: number }[] = [];
  for (const [name, value] of formData.entries()) {
    const index = /^qty-(\d+)$/.exec(name)?.[1];
    if (index === undefined || typeof value !== 'string' || value.trim() === '')
      continue;
    const unit = formData.get(`unit-${index}`);
    if (!isSaleUnit(unit)) return undefined;
    const quantity = parseQuantity(value.trim(), unit, language);
    if (quantity === undefined || quantity < 0) return undefined;
    if (quantity > 0) lines.push({ itemIndex: Number(index), quantity });
  }
  return lines;
};
