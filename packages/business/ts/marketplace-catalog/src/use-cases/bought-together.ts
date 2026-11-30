import { UNIVERSAL_DEVICE_MODEL } from '@r10c/business-ts-catalog-contracts';

/** How many cards a "bought together" strip holds: one row at four columns. */
export const BOUGHT_TOGETHER_SIZE = 4;

/** What the merge needs to know about an offering, in view or a candidate. */
export interface TogetherOffering {
  readonly offeringId: string;
  readonly vendorId: string;
  readonly categoryId?: string | undefined;
  readonly variantGroup?: string | undefined;
  readonly fitsDeviceModelIds?: readonly string[] | undefined;
  readonly suggestedOfferingIds?: readonly string[] | undefined;
  readonly kitComponents?:
    readonly { readonly offeringId: string }[] | undefined;
}

/**
 * Whether `candidate` is a companion by fit: the same vendor, a phone both
 * are made for (never `universal`, which fits everything and so says
 * nothing), and another category — a case suggests a protector, not
 * another case.
 */
export const fitsWith = (
  offering: TogetherOffering,
  candidate: TogetherOffering,
): boolean => {
  if (candidate.vendorId !== offering.vendorId) return false;
  if (candidate.categoryId === offering.categoryId) return false;
  const phones = (offering.fitsDeviceModelIds ?? []).filter(
    id => id !== UNIVERSAL_DEVICE_MODEL,
  );
  return (candidate.fitsDeviceModelIds ?? []).some(id => phones.includes(id));
};

/**
 * What a "bought together" strip shows beside `offering`
 * ([ADR 0087](../../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md) §6):
 * what the vendor authored, then what orders taught, then — while the strip
 * is short — what fits the same phone in another category. It leaves out the
 * offering itself, its variant siblings (the picker already offers them), a
 * kit's own components (the page already lists them), and anything in
 * `exclude` (what the cart already holds). Ids only: the caller reads the
 * cards and drops any not on sale.
 *
 * `candidates` are offerings the caller read for the fit rule, and also
 * name the variant group of any id it knows, so a learned sibling is caught.
 */
export const boughtTogether = (input: {
  readonly offering: TogetherOffering;
  readonly learned?: readonly string[];
  readonly candidates?: readonly TogetherOffering[];
  readonly exclude?: readonly string[];
  readonly size?: number;
}): readonly string[] => {
  const { offering } = input;
  const size = input.size ?? BOUGHT_TOGETHER_SIZE;
  const candidates = input.candidates ?? [];
  const groupOf = new Map(
    candidates.map(one => [one.offeringId, one.variantGroup]),
  );
  const left = new Set([
    offering.offeringId,
    ...(offering.kitComponents ?? []).map(one => one.offeringId),
    ...(input.exclude ?? []),
  ]);
  const sibling = (id: string) =>
    offering.variantGroup !== undefined &&
    groupOf.get(id) === offering.variantGroup;
  const chosen: string[] = [];
  const offer = (id: string) => {
    if (chosen.length >= size || left.has(id) || sibling(id)) return;
    left.add(id);
    chosen.push(id);
  };
  for (const id of offering.suggestedOfferingIds ?? []) offer(id);
  for (const id of input.learned ?? []) offer(id);
  for (const candidate of candidates)
    if (fitsWith(offering, candidate)) offer(candidate.offeringId);
  return chosen;
};
