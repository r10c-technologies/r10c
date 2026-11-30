import { permissionForUseCase } from '@entifix/authz';
import {
  EntityRepositoryFactoryTag,
  type RepositoryFailure,
} from '@entifix/business';
import { Failure, useCase } from '@entifix/core';
import {
  catalogPublishedEvent,
  characteristicRowOf,
  characteristicValueEntryOf,
  MediaReference,
} from '@r10c/business-ts-catalog-contracts';
import {
  type Characteristic,
  CHARACTERISTIC_VALUE_TYPES,
  characteristicsRefusal,
  type CharacteristicValue,
  characteristicValuesOf,
  isSellableRule,
  type KitComponent,
  missingCharacteristics,
  normalizedVariant,
  type PricePer,
  priceTiersRefusal,
  type SaleUnit,
  variantKeyOf,
  VariantValue,
} from '@r10c/business-ts-sales-vocabulary';
import { Effect, Schema } from 'effect';

import type { ImportRejection } from '../../entities/catalog-import';
import { CatalogImport } from '../../entities/catalog-import';
import { ProductOffering } from '../../entities/product-offering';
import { ProductOfferingPrice } from '../../entities/product-offering-price';
import { ProductSpecification } from '../../entities/product-specification';
import {
  CatalogImportCommandsTag,
  type ImportedRowOutcome,
  type UpdatedRow,
} from '../../ports/catalog-import';
import {
  type CatalogImportMode,
  CatalogImportModes,
} from '../../values/catalog-import-status';
import {
  DEFAULTED_IMPORT_COLUMNS,
  IMPORT_COLUMNS,
  IMPORT_DUPLICATE,
  IMPORT_READ_REFUSALS,
  IMPORT_REFERENCE_UNRESOLVED,
  IMPORT_SPECIFICATION_CHANGED,
  type ImportColumn,
  type ImportRow,
  importRowRefusal,
  KIT_INVALID,
  PRICE_TIERS_INVALID,
  SALE_RULE_INVALID,
  VARIANT_INVALID,
  variantColumnOf,
} from '../../values/import-sheet';
import { contentHashOf } from '../../values/specification-lifecycle';
import { kitRefusalOf } from '../set-kit/set-kit.uc';
import { seriesKeyOf, VARIANT_SIBLINGS_PAGE } from '../set-variant/series';
import { variantSlotOf } from '../set-variant/set-variant.uc';
import { startSpecificationSeries } from '../specification-lifecycle/specification-flows';
import {
  kitStockOfOffering,
  offeringPublication,
  stockSourceOf,
  suggestionsOnSaleOf,
} from '../transition-offering/transition-offering';

/** One row on the wire: what `toImportRows` answered in the browser. */
export const ImportRowSchema = Schema.Struct({
  rowNumber: Schema.Int,
  sku: Schema.optional(Schema.String),
  name: Schema.String,
  description: Schema.optional(Schema.String),
  brandId: Schema.optional(Schema.String),
  categoryId: Schema.optional(Schema.String),
  fitsDeviceModelIds: Schema.optional(Schema.Array(Schema.String)),
  imageUrl: Schema.optional(Schema.String),
  amount: Schema.Int,
  currency: Schema.String,
  pricePer: Schema.Int,
  saleUnit: Schema.String,
  quantityStep: Schema.Int,
  quantityMinimum: Schema.Int,
  tiers: Schema.optional(
    Schema.Array(Schema.Struct({ from: Schema.Int, amount: Schema.Int })),
  ),
  defaulted: Schema.optional(
    Schema.Array(Schema.Literals(DEFAULTED_IMPORT_COLUMNS)),
  ),
  variantOf: Schema.optional(Schema.String),
  variantValues: Schema.optional(Schema.Array(VariantValue)),
  kit: Schema.optional(
    Schema.Array(Schema.Struct({ sku: Schema.String, quantity: Schema.Int })),
  ),
  suggests: Schema.optional(Schema.Array(Schema.String)),
  characteristics: Schema.optional(
    Schema.Array(
      Schema.Struct({
        code: Schema.String,
        value: Schema.String,
        label: Schema.String,
        valueType: Schema.Literals(CHARACTERISTIC_VALUE_TYPES),
        termId: Schema.optional(Schema.String),
        choices: Schema.optional(Schema.String),
      }),
    ),
  ),
});

/**
 * What `import` accepts: the file's name for the record, how, the rows the
 * sheet held that could be read, and those that could not (#786). A row read
 * is checked again here; one unread was never a row, so all the record can do
 * is count it rejected, which writes nothing — and only for the two refusals
 * reading a cell can make, so a body cannot put words on the record.
 */
export const ImportCatalogPayload = Schema.Struct({
  fileName: Schema.String,
  mode: Schema.Literals(CatalogImportModes),
  rows: Schema.Array(ImportRowSchema),
  unread: Schema.optional(
    Schema.Array(
      Schema.Struct({
        rowNumber: Schema.Int,
        code: Schema.Literals(IMPORT_READ_REFUSALS),
        column: Schema.Literals(IMPORT_COLUMNS),
      }),
    ),
  ),
});

export type ImportCatalogPayload = typeof ImportCatalogPayload.Type;

export const IMPORT_TOO_LARGE = 'importTooLarge';

/**
 * A sheet past the rows one request takes. Refused whole, before any row is
 * written: half a sheet imported because the rest did not fit is a catalog
 * nobody can reason about.
 */
export class ImportTooLarge extends Failure.invalid<ImportTooLarge>()(
  'ImportTooLarge',
  IMPORT_TOO_LARGE,
  { rows: Schema.Number, max: Schema.Number },
  {
    message: ({ rows, max }) =>
      `an import takes at most ${String(max)} rows; this one has ${String(rows)}`,
  },
) {}

/** Everything an import is run with that is not in its body. */
export interface ImportCatalogInput {
  readonly organizationId: string;
  /**
   * The request's `Idempotency-Key`: the import's id, and with each row's
   * number the claim that row is written under.
   */
  readonly key: string;
  /** The emitting slice, for a publication's `source`. */
  readonly source: string;
  readonly at: Date;
  /** `catalog.importMaxRows`, read by the shell from configuration. */
  readonly maxRows: number;
  readonly payload: ImportCatalogPayload;
}

/** The `errors` codes a row's characteristics are refused with. */
const CHARACTERISTICS_INVALID = 'characteristicsInvalid';
const CHARACTERISTIC_VALUES_INVALID = 'characteristicValuesInvalid';
const CHARACTERISTICS_INCOMPLETE = 'characteristicsIncomplete';

/**
 * What a row's `característica:` cells become (ADR 0084 §9): for a row that
 * creates its product, the rows its new specification declares and the values
 * its offering holds; for a row on a version that exists, only values,
 * checked against what that version declares. A refusal answers the code it
 * is recorded with, as a save of either would.
 */
const characteristicsOfRow = (
  cells: NonNullable<ImportRow['characteristics']>,
  declared: readonly Characteristic[] | undefined,
):
  | { readonly code: string }
  | {
      readonly rows?: readonly Characteristic[];
      readonly values: CharacteristicValue[];
    } => {
  const rows =
    declared ??
    cells.map(({ code, label, valueType, termId, choices }) => ({
      code,
      label,
      valueType,
      ...(termId === undefined ? {} : { termId }),
      ...(choices === undefined ? {} : { choices }),
    }));
  if (declared === undefined && characteristicsRefusal(rows) !== undefined)
    return { code: CHARACTERISTICS_INVALID };
  const checked = characteristicValuesOf(
    rows,
    cells.map(({ code, value }) => ({ code, value })),
  );
  if ('problem' in checked) return { code: CHARACTERISTIC_VALUES_INVALID };
  return declared === undefined
    ? { rows, values: checked.values }
    : { values: checked.values };
};

/** The records one row stands for, before the store numbers them. */
const recordsOf = (
  row: ImportRow,
  mode: CatalogImportMode,
  at: Date,
  pinned?: ProductSpecification,
) => {
  // A variant of another row's product pins that product's specification as
  // it stands (ADR 0084 §9); any other row starts a series of its own.
  const specification =
    pinned ?? startSpecificationSeries(new ProductSpecification('', row.name));
  if (pinned === undefined) {
    specification.id = globalThis.crypto.randomUUID();
    specification.description = row.description;
    specification.brandId = row.brandId;
    specification.categoryId = row.categoryId;
    specification.fitsDeviceModelIds = row.fitsDeviceModelIds;
    specification.media =
      row.imageUrl === undefined
        ? undefined
        : [new MediaReference(row.imageUrl, row.name)];
  }

  const offering = new ProductOffering(row.name, String(specification.id));
  offering.id = globalThis.crypto.randomUUID();
  offering.sku = row.sku;
  // Checked by `importRowRefusal` before this is reached.
  offering.saleUnit = row.saleUnit as SaleUnit;
  offering.quantityStep = row.quantityStep;
  offering.quantityMinimum = row.quantityMinimum;
  offering.revision = 1;

  const price = new ProductOfferingPrice(
    String(offering.id),
    row.amount,
    row.currency,
  );
  price.id = globalThis.crypto.randomUUID();
  price.pricePer = row.pricePer as PricePer;
  price.tiers =
    row.tiers === undefined || row.tiers.length === 0
      ? undefined
      : row.tiers.map(({ from, amount }) => ({ from, amount }));
  price.revision = 1;

  if (mode === 'publish') {
    // Released and on sale in the same write: the version the offering pins
    // is the series' first, and it is active from the moment it exists. A
    // pinned one is already what it is.
    if (pinned === undefined) {
      specification.lifecycleStatus = 'active';
      specification.validFrom = at;
    }
    offering.status = 'published';
    offering.statusChangedAt = at;
  }
  return { specification, offering, price };
};

/**
 * The first merchandising cell a row states: a variant row pins another
 * row's specification, so stating one of its own says something the sheet
 * cannot write (ADR 0084 §9).
 */
const specificationCellOf = (row: ImportRow): ImportColumn | undefined => {
  if (row.description !== undefined) return 'description';
  if (row.brandId !== undefined) return 'brand';
  if (row.categoryId !== undefined) return 'category';
  if (row.fitsDeviceModelIds !== undefined) return 'fits';
  if (row.imageUrl !== undefined) return 'image';
  return undefined;
};

/**
 * The version of a product a new variant pins: the series' active one, or —
 * with none active — its latest, or the one the base pins when the series
 * reads as nothing else (ADR 0079 §1).
 */
const currentVersionOf = (
  pinnedByBase: ProductSpecification,
  versions: readonly ProductSpecification[],
): ProductSpecification => {
  const series = [pinnedByBase, ...versions];
  return (
    series.find(one => one.lifecycleStatus === 'active') ??
    series.reduce((latest, one) =>
      Number(one.version) > Number(latest.version) ? one : latest,
    )
  );
};

/** The domain's own codes, for a row refused as a save or a publication would be. */
const SALE_UNIT_FIXED = 'saleUnitFixed';
const SPECIFICATION_NOT_ACTIVE = 'specificationNotActive';
const STOCK_SOURCE_INVALID = 'stockSourceInvalid';
const STALE_REVISION = 'staleRevision';

/** Why a row may not change the offering its SKU names: a column and a code. */
interface UpdateRefusal {
  readonly code: string;
  readonly column: ImportColumn;
}

const sameIds = (
  given: readonly string[],
  held: readonly string[] | undefined,
) => [...given].sort().join('\n') === [...(held ?? [])].sort().join('\n');

/**
 * The first cell the row gives that differs from the product it names. A cell
 * left empty keeps what the product has, so a sheet of prices alone updates
 * prices; a merchandising cell that says something else is a revision of the
 * specification, which a sheet does not make (ADR 0084 §8).
 */
const merchandisingChange = (
  row: ImportRow,
  specification: ProductSpecification | undefined,
): ImportColumn | undefined => {
  if (
    row.description !== undefined &&
    row.description !== specification?.description
  )
    return 'description';
  if (row.brandId !== undefined && row.brandId !== specification?.brandId)
    return 'brand';
  if (
    row.categoryId !== undefined &&
    row.categoryId !== specification?.categoryId
  )
    return 'category';
  if (
    row.fitsDeviceModelIds !== undefined &&
    !sameIds(row.fitsDeviceModelIds, specification?.fitsDeviceModelIds)
  )
    return 'fits';
  if (
    row.imageUrl !== undefined &&
    !(specification?.media ?? []).some(({ url }) => url === row.imageUrl)
  )
    return 'image';
  return undefined;
};

/**
 * The offering and price a row changes them into, or why it may not.
 *
 * A sale-term cell the sheet left empty keeps what the product has, rather
 * than the default a new product would take: a sheet of prices alone must not
 * reset a step of six to one or drop the volume tiers (ADR 0084 §8). The terms
 * that result are then asked what a save would ask of them, since a lower
 * price under the stored tiers can leave a tier no cheaper than the base.
 *
 * The unit is never changed here, whatever the offering's standing:
 * `set-sale-unit` owns it, and a unit moved under stored quantities would
 * change what each of them means (ADR 0082 §8). An empty unit cell is the
 * product's unit, but the row's quantities were read in the default one, so
 * a row that leaves the unit empty and states a quantity for a product sold
 * in another unit is refused rather than read in the wrong scale.
 */
const updatedRecordsOf = (
  row: ImportRow,
  offering: ProductOffering,
  price: ProductOfferingPrice | undefined,
  specification: ProductSpecification | undefined,
):
  | UpdateRefusal
  | { offering: ProductOffering; price: ProductOfferingPrice } => {
  const kept = new Set(row.defaulted);
  const statesQuantity =
    !kept.has('step') || !kept.has('minimum') || !kept.has('tiers');
  if (
    row.saleUnit !== offering.saleUnit &&
    (!kept.has('unit') || statesQuantity)
  )
    return { code: SALE_UNIT_FIXED, column: 'unit' };
  const changed = merchandisingChange(row, specification);
  if (changed !== undefined)
    return { code: IMPORT_SPECIFICATION_CHANGED, column: changed };

  const rule = {
    saleUnit: offering.saleUnit,
    quantityStep: kept.has('step') ? offering.quantityStep : row.quantityStep,
    quantityMinimum: kept.has('minimum')
      ? offering.quantityMinimum
      : row.quantityMinimum,
  };
  if (!isSellableRule(rule))
    return { code: SALE_RULE_INVALID, column: 'minimum' };
  const pricePer = (
    kept.has('pricePer') && price !== undefined ? price.pricePer : row.pricePer
  ) as PricePer;
  const tiers = kept.has('tiers')
    ? price?.tiers
    : row.tiers?.map(({ from, amount }) => ({ from, amount }));
  if (
    tiers !== undefined &&
    tiers.length > 0 &&
    priceTiersRefusal(tiers, { amount: row.amount, pricePer }, rule) !==
      undefined
  )
    return { code: PRICE_TIERS_INVALID, column: 'tiers' };

  // A characteristic cell states a value; one left empty keeps what the
  // offering holds, as a sale-term cell does (ADR 0084 §8).
  if (row.characteristics !== undefined) {
    const declared = specification?.characteristics ?? [];
    const stated = characteristicsOfRow(row.characteristics, declared);
    if ('code' in stated) return { code: stated.code, column: 'name' };
    // What it holds for a code the pinned version still declares, under what
    // the row states: a value checked when it was set reads again.
    const codes = new Set(declared.map(({ code }) => code));
    const byCode = new Map(
      (offering.characteristicValues ?? [])
        .filter(({ code }) => codes.has(code))
        .map(({ code, value }) => [code, value]),
    );
    for (const { code, value } of stated.values) byCode.set(code, value);
    const { values } = characteristicValuesOf(
      declared,
      [...byCode].map(([code, value]) => ({ code, value })),
    ) as { readonly values: CharacteristicValue[] };
    offering.characteristicValues =
      values.length === 0 ? undefined : values.map(characteristicValueEntryOf);
  }

  offering.name = row.name;
  offering.quantityStep = rule.quantityStep;
  offering.quantityMinimum = rule.quantityMinimum;
  const repriced =
    price ??
    Object.assign(new ProductOfferingPrice(String(offering.id)), {
      id: globalThis.crypto.randomUUID(),
    });
  repriced.amount = row.amount;
  repriced.currency = row.currency;
  repriced.pricePer = pricePer;
  repriced.tiers =
    tiers === undefined || tiers.length === 0 ? undefined : tiers;
  return { offering, price: repriced };
};

/**
 * Load a vendor's catalog from a sheet
 * ([ADR 0084](../../../../../../../docs/adr/0084-a-catalog-import-is-a-record-and-a-row-is-one-unit-of-work.md)):
 * each row a product, the way it is sold and its price — drafts, or released
 * and on sale.
 *
 * **Every row is asked what a form save would ask**, through the same pure
 * rules (`importRowRefusal`), whatever the browser's preview already said.
 * A refused row is reported on the import's record with its `errors` code
 * and never ends the run; a store that fails ends it, and resubmitting the
 * same sheet under the same key resumes where it stopped.
 *
 * **A SKU decides between a create and an update** (ADR 0084 §8). A row whose
 * SKU names an offering of the catalog changes that offering's name, sale
 * terms and price — and republishes it in the same unit when it is on sale,
 * checked as a publication is; a draft stays a draft. A row with a new SKU, or
 * none, creates a product, and is refused `importDuplicate` when one of the
 * same name is in design or on sale: which of two same-named products a sheet
 * means is not something to guess. Two imports racing on one new name are not
 * caught here — exactly as two people creating it through the form are not;
 * two racing on one new SKU are, by the store.
 *
 * `unbound`: it acts on no record and no selection, and the back office
 * reaches it only through its wizard (`form`), never as a toolbar button.
 */
@useCase({
  entity: CatalogImport,
  key: 'import',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:catalog-import.useCases.import',
  payload: ImportCatalogPayload,
  form: 'catalog-import',
  errors: [ImportTooLarge],
})
export class ImportCatalogUC {
  static run(input: ImportCatalogInput) {
    return Effect.gen(function* () {
      const { organizationId, key, at, payload } = input;
      const unread = payload.unread ?? [];
      const sheetRows = payload.rows.length + unread.length;
      if (sheetRows > input.maxRows) {
        return yield* new ImportTooLarge({
          rows: sheetRows,
          max: input.maxRows,
        });
      }

      const commands = yield* CatalogImportCommandsTag;
      const factory = yield* EntityRepositoryFactoryTag;
      const specifications = yield* factory.for(ProductSpecification, {
        organizationId,
      });
      const offerings = yield* factory.for(ProductOffering, { organizationId });
      const prices = yield* factory.for(ProductOfferingPrice, {
        organizationId,
      });

      /**
       * The offerings this run wrote, by SKU, with the specification each
       * pins: the earlier rows a later one may name (ADR 0084 §9).
       */
      const writtenRows = new Map<
        string,
        {
          readonly offering: ProductOffering;
          readonly specification: ProductSpecification;
        }
      >();
      const writtenById = (id: string) =>
        Array.from(writtenRows.values()).find(
          one => String(one.offering.id) === id,
        )?.offering;

      /** The offering a SKU names: an earlier row's, or the catalog's. */
      const bySku = (sku: string) =>
        Effect.gen(function* () {
          const earlier = writtenRows.get(sku)?.offering;
          if (earlier !== undefined) return earlier;
          return (yield* offerings.load<ProductOffering>({
            filtering: [{ property: 'sku', operator: 'eq', value: sku }],
            pageSize: 1,
          })).items[0];
        });

      /** Each SKU's offering id, or the refusal of the first naming nothing. */
      const idsOf = (
        skus: readonly string[],
        column: ImportColumn,
      ): Effect.Effect<
        readonly string[] | UpdateRefusal,
        RepositoryFailure,
        never
      > =>
        Effect.gen(function* () {
          const ids: string[] = [];
          for (const sku of skus) {
            const found = yield* bySku(sku);
            if (found === undefined)
              return { code: IMPORT_REFERENCE_UNRESOLVED, column };
            ids.push(String(found.id));
          }
          return ids;
        });

      /**
       * A row's kit and suggestions, set on `offering` as `set-kit` and
       * `set-suggestions` would set them and asked what they would ask, or
       * why not. A column the row leaves empty keeps what the offering has.
       */
      const composeOnto = (row: ImportRow, offering: ProductOffering) =>
        Effect.gen(function* () {
          if (row.kit !== undefined) {
            const named = yield* idsOf(
              row.kit.map(({ sku }) => sku),
              'kit',
            );
            if (!Array.isArray(named)) return named as UpdateRefusal;
            const components: KitComponent[] = row.kit.map(
              ({ quantity }, at) => ({
                offeringId: named[at] as string,
                quantity,
              }),
            );
            const problem = yield* kitRefusalOf(
              offerings,
              offering,
              components,
              writtenById,
            );
            if (problem !== undefined)
              return { code: KIT_INVALID, column: 'kit' } as const;
            offering.kitComponents = components;
            offering.kitSize = components.length;
          }
          if (row.suggests !== undefined) {
            const named = yield* idsOf(row.suggests, 'suggests');
            if (!Array.isArray(named)) return named as UpdateRefusal;
            // Its shape — four at most, each once, never itself by its SKU —
            // was `importRowRefusal`'s; distinct SKUs name distinct offerings.
            offering.suggestedOfferingIds = [...named];
          }
          return undefined;
        });

      /**
       * Why an update row's variant cells name another product or another
       * combination than the offering is, or `undefined`. Which product an
       * offering belongs to, and which variant of it, is `set-variant`'s to
       * change; a sheet that states either states it as it is (§9).
       */
      const variantChangeOf = (
        row: ImportRow,
        offering: ProductOffering,
        specification: ProductSpecification | undefined,
      ) =>
        Effect.gen(function* () {
          if (row.variantOf !== undefined) {
            const base = yield* bySku(row.variantOf);
            if (base === undefined)
              return {
                code: IMPORT_REFERENCE_UNRESOLVED,
                column: 'variantOf',
              } as const;
            const [baseSpecification] =
              (yield* specifications.load<ProductSpecification>({
                filtering: [
                  {
                    property: 'id',
                    operator: 'eq',
                    value: base.specificationId,
                  },
                ],
                pageSize: 1,
              })).items;
            if (
              specification === undefined ||
              baseSpecification === undefined ||
              seriesKeyOf(baseSpecification) !== seriesKeyOf(specification)
            )
              return {
                code: IMPORT_SPECIFICATION_CHANGED,
                column: 'variantOf',
              } as const;
          }
          if (
            row.variantValues !== undefined &&
            variantKeyOf(row.variantValues) !==
              variantKeyOf(offering.variantValues ?? [])
          )
            return {
              code: IMPORT_SPECIFICATION_CHANGED,
              column: variantColumnOf(row),
            } as const;
          return undefined;
        });

      /**
       * What an update row writes, or why it may not: the records it changes
       * and, for an offering on sale, the republication — checked exactly as
       * `publish` checks one, since the import announces it in its stead.
       */
      const updateOf = (row: ImportRow, offering: ProductOffering) =>
        Effect.gen(function* () {
          const [specification] =
            (yield* specifications.load<ProductSpecification>({
              filtering: [
                {
                  property: 'id',
                  operator: 'eq',
                  value: offering.specificationId,
                },
              ],
              pageSize: 1,
            })).items;
          const [price] = (yield* prices.load<ProductOfferingPrice>({
            filtering: [
              {
                property: 'offeringId',
                operator: 'eq',
                value: String(offering.id),
              },
            ],
            pageSize: 1,
          })).items;
          const records = updatedRecordsOf(row, offering, price, specification);
          if ('code' in records) return records;
          const variant = yield* variantChangeOf(row, offering, specification);
          if (variant !== undefined) return variant;
          const composed = yield* composeOnto(row, records.offering);
          if (composed !== undefined) return composed;
          const base = { ...records, priceIsNew: price === undefined };
          if (offering.status !== 'published')
            return { ...base, event: undefined } satisfies UpdatedRow;
          if (specification?.lifecycleStatus !== 'active')
            return { code: SPECIFICATION_NOT_ACTIVE, column: 'sku' } as const;
          const stockSource = yield* stockSourceOf(offerings, offering);
          if (typeof stockSource === 'string')
            return { code: STOCK_SOURCE_INVALID, column: 'sku' } as const;
          const kit = yield* kitStockOfOffering(offerings, offering);
          if (typeof kit === 'string')
            return { code: KIT_INVALID, column: 'sku' } as const;
          const suggested = yield* suggestionsOnSaleOf(offerings, offering);
          offering.statusChangedAt = at;
          return {
            ...base,
            event: catalogPublishedEvent(
              offeringPublication({
                offering,
                specification,
                price: records.price,
                vendorId: organizationId,
                at,
                ...(stockSource === undefined ? {} : { stockSource }),
                ...(kit === undefined ? {} : { kitComponents: kit }),
                ...(suggested === undefined
                  ? {}
                  : { suggestedOfferingIds: suggested }),
              }),
              input.source,
            ),
          } satisfies UpdatedRow;
        });

      const rejections: ImportRejection[] = [];
      const written: ImportedRowOutcome[] = [];
      const reject = (rowNumber: number, code: string, column: string) => {
        rejections.push({ rowNumber, code, column });
      };

      for (const row of payload.rows) {
        const refused = importRowRefusal(row);
        if (refused !== undefined) {
          reject(refused.rowNumber, refused.code, refused.column);
          continue;
        }
        const rowKey = `${key}:${String(row.rowNumber)}`;
        const earlier = yield* commands.claimed(organizationId, rowKey);
        if (earlier !== undefined) {
          written.push(earlier);
          continue;
        }
        if (
          row.sku !== undefined &&
          payload.rows.some(
            other => other.rowNumber < row.rowNumber && other.sku === row.sku,
          )
        ) {
          reject(row.rowNumber, IMPORT_DUPLICATE, 'sku');
          continue;
        }
        const coded =
          row.sku === undefined
            ? undefined
            : (yield* offerings.load<ProductOffering>({
                filtering: [
                  { property: 'sku', operator: 'eq', value: row.sku },
                ],
                pageSize: 1,
              })).items[0];
        if (coded !== undefined) {
          const update = yield* updateOf(row, coded);
          if ('code' in update) {
            reject(row.rowNumber, update.code, update.column);
            continue;
          }
          const outcome = yield* commands.updateRow(
            organizationId,
            rowKey,
            update,
          );
          if (outcome !== 'changed') {
            written.push(outcome);
            continue;
          }
          // Another attempt at this sheet may have been the one to move it.
          const raced = yield* commands.claimed(organizationId, rowKey);
          if (raced !== undefined) written.push(raced);
          else reject(row.rowNumber, STALE_REVISION, 'sku');
          continue;
        }
        // A variant of another row's product pins that product's
        // specification (§9): it states none of its own, and must name one
        // the catalog holds — on sale, when the sheet publishes.
        let pinned: ProductSpecification | undefined;
        if (row.variantOf !== undefined) {
          const base = yield* bySku(row.variantOf);
          if (base === undefined) {
            reject(row.rowNumber, IMPORT_REFERENCE_UNRESOLVED, 'variantOf');
            continue;
          }
          const stated = specificationCellOf(row);
          if (stated !== undefined) {
            reject(row.rowNumber, IMPORT_SPECIFICATION_CHANGED, stated);
            continue;
          }
          const pinnedByBase =
            writtenRows.get(row.variantOf)?.specification ??
            (yield* specifications.load<ProductSpecification>({
              filtering: [
                { property: 'id', operator: 'eq', value: base.specificationId },
              ],
              pageSize: 1,
            })).items[0];
          if (pinnedByBase === undefined) {
            reject(row.rowNumber, IMPORT_REFERENCE_UNRESOLVED, 'variantOf');
            continue;
          }
          // The product is the series, and the base may still pin a version
          // retired since (ADR 0079): the variant pins the series' active
          // version, or — drafting — its latest one.
          pinned = currentVersionOf(
            pinnedByBase,
            (yield* specifications.load<ProductSpecification>({
              filtering: [
                {
                  property: 'specKey',
                  operator: 'eq',
                  value: seriesKeyOf(pinnedByBase),
                },
              ],
              pageSize: VARIANT_SIBLINGS_PAGE,
            })).items,
          );
          if (
            payload.mode === 'publish' &&
            pinned.lifecycleStatus !== 'active'
          ) {
            reject(row.rowNumber, SPECIFICATION_NOT_ACTIVE, 'variantOf');
            continue;
          }
        }

        const named =
          pinned === undefined
            ? yield* specifications.load<ProductSpecification>({
                filtering: [
                  { property: 'name', operator: 'eq', value: row.name },
                ],
                pageSize: 10,
              })
            : { items: [] as ProductSpecification[] };
        if (
          named.items.some(
            ({ lifecycleStatus }) =>
              lifecycleStatus === 'in-design' || lifecycleStatus === 'active',
          ) ||
          payload.rows.some(
            other =>
              pinned === undefined &&
              other.rowNumber < row.rowNumber &&
              other.sku === undefined &&
              row.sku === undefined &&
              other.name.trim().toLowerCase() === row.name.trim().toLowerCase(),
          )
        ) {
          // ⚠️ The product may be this very row, written by another attempt
          // at the same sheet between the claim read above and this one: its
          // claim commits with its records, so a product seen here has a
          // claim to be seen too. Measured — ten attempts at once refused
          // three rows of their own sheet as duplicates without this read.
          const raced = yield* commands.claimed(organizationId, rowKey);
          if (raced !== undefined) {
            written.push(raced);
            continue;
          }
          reject(row.rowNumber, IMPORT_DUPLICATE, 'name');
          continue;
        }

        const records = recordsOf(row, payload.mode, at, pinned);
        const { offering } = records;
        // A new product's characteristics are declared by its own cells; a
        // variant states values against the version it joins (ADR 0084 §9).
        if (row.characteristics !== undefined) {
          const stated = characteristicsOfRow(
            row.characteristics,
            pinned === undefined ? undefined : (pinned.characteristics ?? []),
          );
          if ('code' in stated) {
            reject(row.rowNumber, stated.code, 'name');
            continue;
          }
          if (stated.rows !== undefined)
            records.specification.characteristics =
              stated.rows.length === 0
                ? undefined
                : stated.rows.map(characteristicRowOf);
          offering.characteristicValues =
            stated.values.length === 0
              ? undefined
              : stated.values.map(characteristicValueEntryOf);
        }
        // On sale in the same write, so checked as a publication is.
        if (
          payload.mode === 'publish' &&
          missingCharacteristics(
            records.specification.characteristics ?? [],
            offering.characteristicValues,
          ).length > 0
        ) {
          reject(row.rowNumber, CHARACTERISTICS_INCOMPLETE, 'name');
          continue;
        }
        if (row.variantValues !== undefined)
          offering.variantValues = normalizedVariant(row.variantValues);
        const composed = yield* composeOnto(row, offering);
        if (composed !== undefined) {
          reject(row.rowNumber, composed.code, composed.column);
          continue;
        }
        // The combination is checked against the product's other variants
        // here and claimed by the store with the offering; a new product has
        // none yet, so its first variant only claims (ADR 0085).
        let variantKey: string | undefined;
        if (offering.variantValues !== undefined) {
          const slot =
            pinned === undefined
              ? { key: variantKeyOf(offering.variantValues) }
              : yield* variantSlotOf(
                  organizationId,
                  offerings,
                  offering,
                  offering.variantValues,
                  seriesKeyOf(pinned),
                );
          if (slot === undefined || typeof slot === 'string') {
            reject(row.rowNumber, VARIANT_INVALID, variantColumnOf(row));
            continue;
          }
          variantKey = slot.key;
        }
        // On sale in the same write, so checked as a publication is: what one
        // kit takes from each component, and which suggestions are on sale.
        const kitStock =
          payload.mode === 'publish'
            ? yield* kitStockOfOffering(offerings, offering)
            : undefined;
        if (typeof kitStock === 'string') {
          reject(row.rowNumber, KIT_INVALID, 'kit');
          continue;
        }
        const suggested =
          payload.mode === 'publish'
            ? yield* suggestionsOnSaleOf(offerings, offering)
            : undefined;
        const created = yield* commands.importRow(organizationId, rowKey, {
          ...records,
          ...(pinned === undefined ? {} : { pinned: true }),
          ...(variantKey === undefined ? {} : { variantKey }),
          seal: specification =>
            payload.mode === 'draft'
              ? Effect.succeed(undefined)
              : Effect.gen(function* () {
                  // A pinned specification is released already, its hash
                  // with it.
                  if (pinned === undefined)
                    specification.contentHash =
                      yield* contentHashOf(specification);
                  return catalogPublishedEvent(
                    offeringPublication({
                      offering,
                      specification,
                      price: records.price,
                      vendorId: organizationId,
                      at,
                      ...(kitStock === undefined
                        ? {}
                        : { kitComponents: kitStock }),
                      ...(suggested === undefined
                        ? {}
                        : { suggestedOfferingIds: suggested }),
                    }),
                    input.source,
                  );
                }),
        });
        if (created !== 'skuTaken' && created !== 'variantTaken') {
          written.push(created);
          if (row.sku !== undefined)
            writtenRows.set(row.sku, {
              offering,
              specification: records.specification,
            });
          continue;
        }
        // Another sheet took the code or the combination between this row's
        // reads and its write — or another attempt at this one did, and
        // claimed the row.
        const raced = yield* commands.claimed(organizationId, rowKey);
        if (raced !== undefined) written.push(raced);
        else if (created === 'variantTaken')
          reject(row.rowNumber, VARIANT_INVALID, variantColumnOf(row));
        else reject(row.rowNumber, IMPORT_DUPLICATE, 'sku');
      }

      for (const problem of unread)
        reject(problem.rowNumber, problem.code, problem.column);
      rejections.sort((one, other) => one.rowNumber - other.rowNumber);

      const record = new CatalogImport(payload.fileName);
      record.id = key;
      record.mode = payload.mode;
      record.importedAt = at;
      record.rowCount = sheetRows;
      record.createdCount = written.filter(
        ({ change }) => change === 'create',
      ).length;
      record.updatedCount = written.filter(
        ({ change }) => change === 'update',
      ).length;
      record.rejectedCount = rejections.length;
      record.rejections = rejections.length === 0 ? undefined : rejections;
      record.status = rejections.length === 0 ? 'completed' : 'partial';
      return yield* commands.record(organizationId, record);
    });
  }
}

/**
 * The permission this use case derives. Import it; never retype the verb — the
 * source scan checks it against the grant table.
 */
export const IMPORT_CATALOG = permissionForUseCase(ImportCatalogUC);
