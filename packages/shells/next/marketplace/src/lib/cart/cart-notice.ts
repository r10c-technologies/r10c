import type { CartRefusal } from './cart-quantity';

/**
 * What the cart action that redirected to the cart did to a line, so the page
 * can announce it in a status region: an add (a3-27), a removal with its way
 * back (a4-6), or a quantity the offering does not sell, refused rather than
 * rounded (ADR 0082 §3).
 *
 * It rides the query string for the reason the checkout outcome does: the
 * action redirects, and the notice has to survive exactly one navigation. The
 * removed count travels with it because the cookie no longer holds the line,
 * and Undo restores what was there, not one.
 */
export type CartNotice =
  | { readonly kind: 'added'; readonly offeringId: string }
  /** Several products added in one submit: "bought together" (ADR 0087). */
  | { readonly kind: 'addedMany'; readonly count: number }
  | {
      readonly kind: 'removed';
      readonly offeringId: string;
      readonly quantity: number;
    }
  | {
      readonly kind: 'refused';
      readonly offeringId: string;
      readonly refusal: CartRefusal;
    };

/** The refusals a notice may name: the sale refusals' `errors` keys. */
const REFUSALS: readonly CartRefusal[] = [
  'quantityUnreadable',
  'quantityBelowMinimum',
  'quantityOffStep',
  'quantityAboveMaximum',
  'lineBelowOneMinorUnit',
];

const refusalOf = (value: string | undefined): CartRefusal | undefined =>
  REFUSALS.find(refusal => refusal === value);

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

const one = (value: string | readonly string[] | undefined) =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** The query a cart action writes for `notice`. */
export const cartNoticeQuery = (notice: CartNotice): string => {
  switch (notice.kind) {
    case 'added':
      return `added=${encodeURIComponent(notice.offeringId)}`;
    case 'addedMany':
      return `addedMany=${String(notice.count)}`;
    case 'removed':
      return `removed=${encodeURIComponent(notice.offeringId)}&quantity=${String(notice.quantity)}`;
    case 'refused':
      return `refused=${encodeURIComponent(notice.offeringId)}&refusal=${notice.refusal}`;
  }
};

/** A count a notice may carry: a whole number of at least `least`. */
const countOf = (value: string | undefined, least: number) => {
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= least ? count : undefined;
};

/**
 * Reads a notice back, refusing anything a cart action would not have written:
 * a quantity that is no positive whole number names no line anyone removed,
 * and a refusal outside the sale refusals names none anyone was refused. Only
 * an id and a key reach the page, which reads the name and the copy itself —
 * never copy from the URL.
 */
export function parseCartNotice(
  query: Query | undefined,
): CartNotice | undefined {
  const added = one(query?.['added']);
  if (added !== undefined) return { kind: 'added', offeringId: added };

  // Two or more: one add is the notice above.
  const many = countOf(one(query?.['addedMany']), 2);
  if (many !== undefined) return { kind: 'addedMany', count: many };

  const refused = one(query?.['refused']);
  if (refused !== undefined) {
    const refusal = refusalOf(one(query?.['refusal']));
    return refusal === undefined
      ? undefined
      : { kind: 'refused', offeringId: refused, refusal };
  }

  const removed = one(query?.['removed']);
  if (removed === undefined) return undefined;
  const quantity = countOf(one(query?.['quantity']), 1);
  return quantity === undefined
    ? undefined
    : { kind: 'removed', offeringId: removed, quantity };
}
