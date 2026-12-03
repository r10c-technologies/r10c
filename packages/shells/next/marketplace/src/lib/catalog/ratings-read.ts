import { marketplaceServiceUrl } from '../cart/checkout-config';

/** How buyers rated one offering, as marketplace-service shows it (ADR 0094). */
export interface OfferingRating {
  readonly offeringId: string;
  /** The mean of its ratings, to one decimal. */
  readonly average: number;
  readonly count: number;
}

const ratingOf = (value: unknown): OfferingRating | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const { offeringId, average, count } = value as Record<string, unknown>;
  return typeof offeringId === 'string' &&
    typeof average === 'number' &&
    typeof count === 'number'
    ? { offeringId, average, count }
    : undefined;
};

/**
 * How buyers rated these offerings — only those rated often enough, which
 * the service decides (ADR 0094). **Never rejects**, for the reason every
 * catalog read does (ADR 0051): a rating is a hint, and a page without it is
 * still a page. A failure is logged and reads as nothing rated.
 */
export const readOfferingRatings = async (
  offeringIds: readonly string[],
): Promise<ReadonlyMap<string, OfferingRating>> => {
  if (offeringIds.length === 0) return new Map();
  try {
    const response = await fetch(
      `${marketplaceServiceUrl()}/offering-rating?ids=${encodeURIComponent(offeringIds.join(','))}`,
    );
    if (!response.ok) throw new Error(`answered ${String(response.status)}`);
    const body = (await response.json()) as { readonly items?: unknown };
    return new Map(
      (Array.isArray(body.items) ? body.items : []).flatMap(item => {
        const rating = ratingOf(item);
        return rating === undefined ? [] : [[rating.offeringId, rating]];
      }),
    );
  } catch (error) {
    console.error(
      `The storefront could not read how buyers rated ${offeringIds.join(', ')}: ${String(error)}`,
    );
    return new Map();
  }
};

/** An average as the shopper's locale writes it, to one decimal. */
export const formatAverage = (average: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);
