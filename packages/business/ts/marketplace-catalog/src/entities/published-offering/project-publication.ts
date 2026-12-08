import type { CatalogPublication } from '@r10c/business-ts-catalog-contracts';
import {
  amountPerThousand,
  type CharacteristicTerm,
  resolveCharacteristics,
} from '@r10c/business-ts-sales-vocabulary';

import { publishedCharacteristicOf } from './published-characteristic';
import { PublishedOffering } from './published-offering.entity';

/** The dictionary terms a publication's characteristics name, by id. */
export type CharacteristicVocabulary = ReadonlyMap<string, CharacteristicTerm>;

const NO_TERMS: CharacteristicVocabulary = new Map();

/** The dictionary terms a publication's characteristics name, once each. */
export const characteristicTermIdsOf = (
  publication: Pick<CatalogPublication, 'characteristics'>,
): string[] =>
  Array.from(
    new Set(
      (publication.characteristics ?? []).flatMap(({ termId }) =>
        termId === undefined ? [] : [termId],
      ),
    ),
  );

/**
 * The record a publication projects to, stamped `at`: every member the
 * snapshot carries, keyed on the offering so republishing replaces rather than
 * accumulates, and the derived {@link PublishedOffering.amountPerThousand} a
 * list orders prices by (ADR 0082 §5).
 *
 * One function for every writer of the projection, so the key a sort reads is
 * derived the same way whichever store holds it.
 */
export const projectPublication = (
  publication: CatalogPublication,
  at: Date,
  vocabulary: CharacteristicVocabulary = NO_TERMS,
  vendorSuspended = false,
  operatorHeld = false,
): PublishedOffering => {
  const projected = new PublishedOffering(
    publication.offeringId,
    publication.vendorId,
    publication.name,
  );
  projected.id = publication.offeringId;
  projected.amount = publication.amount;
  projected.currency = publication.currency;
  projected.pricePer = publication.pricePer;
  projected.tiers = publication.tiers;
  projected.stockOfferingId = publication.stockOfferingId;
  projected.stockFactor = publication.stockFactor;
  projected.stockUnit = publication.stockUnit;
  projected.amountPerThousand = amountPerThousand(publication);
  projected.saleUnit = publication.saleUnit;
  projected.quantityStep = publication.quantityStep;
  projected.quantityMinimum = publication.quantityMinimum;
  projected.availableHint = publication.availableHint;
  projected.vendorSuspended = vendorSuspended;
  projected.operatorHeld = operatorHeld;
  projected.publishedAt = at;
  projected.specificationId = publication.specificationId;
  projected.specificationVersion = publication.specificationVersion;
  projected.sku = publication.sku;
  projected.code = publication.code;
  projected.description = publication.description;
  projected.brandId = publication.brandId;
  projected.categoryId = publication.categoryId;
  projected.media = publication.media;
  projected.fitsDeviceModelIds = publication.fitsDeviceModelIds;
  projected.specKey = publication.specKey;
  projected.variantGroup =
    publication.variantValues === undefined ? undefined : publication.specKey;
  projected.variantValues = publication.variantValues;
  projected.kitComponents = publication.kitComponents;
  projected.kitSize = publication.kitComponents?.length;
  projected.suggestedOfferingIds = publication.suggestedOfferingIds;
  // Resolved here, where the dictionary lives: only a value its term holds
  // becomes a facet, whatever the vendor declared (ADR 0014).
  const characteristics = resolveCharacteristics(
    publication.characteristics ?? [],
    vocabulary,
  );
  projected.characteristics =
    characteristics.rows.length === 0
      ? undefined
      : characteristics.rows.map(publishedCharacteristicOf);
  projected.characteristicTokens =
    characteristics.tokens.length === 0 ? undefined : characteristics.tokens;
  projected.searchText = searchTextOf(publication);
  return projected;
};

/**
 * Every word a buyer may search an offering by, in one string: its name, its
 * SKU, its code, its variant's values and its description (#774).
 */
export const searchTextOf = (publication: CatalogPublication): string =>
  [
    publication.name,
    publication.sku,
    publication.code,
    ...(publication.variantValues ?? []).map(({ value }) => value),
    // "tornillo m8" finds the screw whose name says only "tornillo".
    ...(publication.characteristics ?? []).map(({ value }) => value),
    publication.description,
  ]
    .filter(part => part !== undefined && part !== '')
    .join(' ');
