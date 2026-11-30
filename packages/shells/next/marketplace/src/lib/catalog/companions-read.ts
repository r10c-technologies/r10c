import { marketplaceServiceUrl } from '../cart/checkout-config';

/**
 * What buyers bought with `offeringId`, as marketplace-service learned it from
 * orders (ADR 0087 §5): ids only, most often first. **Never rejects**, for the
 * reason every catalog read does (ADR 0051): a learned suggestion is a hint,
 * and a page without it is still a page. A failure is logged and reads as
 * nothing learned.
 */
export const readLearnedCompanions = async (
  offeringId: string,
): Promise<readonly string[]> => {
  try {
    const response = await fetch(
      `${marketplaceServiceUrl()}/purchase-affinity/${encodeURIComponent(offeringId)}`,
    );
    if (!response.ok) throw new Error(`answered ${String(response.status)}`);
    const body = (await response.json()) as { readonly items?: unknown };
    return Array.isArray(body.items)
      ? body.items.filter((id): id is string => typeof id === 'string')
      : [];
  } catch (error) {
    console.error(
      `The storefront could not read what was bought with ${offeringId}: ${String(error)}`,
    );
    return [];
  }
};

/**
 * Several suggestion lists merged by taking one from each in turn, each
 * offering once, up to `size`: so the cart's first line cannot fill the
 * "complete your order" strip alone (ADR 0087 §6).
 */
export const takeInTurns = <T extends { readonly offeringId: string }>(
  lists: readonly (readonly T[])[],
  size: number,
): readonly T[] => {
  const chosen: T[] = [];
  const longest = Math.max(0, ...lists.map(list => list.length));
  for (let at = 0; at < longest; at += 1)
    for (const list of lists) {
      const one = list[at];
      if (
        one !== undefined &&
        chosen.length < size &&
        !chosen.some(picked => picked.offeringId === one.offeringId)
      )
        chosen.push(one);
    }
  return chosen;
};
