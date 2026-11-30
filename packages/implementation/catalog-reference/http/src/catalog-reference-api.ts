// The fleet's locales, registered before a category's localized name is
// queried as `name.<locale>` (#573): entifix refuses a locale path for a locale
// the process never declared, and without this the service knows only `en`.
import '@r10c/business-ts-i18n/locales';

import {
  defineEntityApi,
  type EntityApiRequest,
  verbEndpoint,
} from '@entifix/business';
import {
  type EntityConstructor,
  entityKey,
  envelopeEntityName,
  readWireSelection,
} from '@entifix/core';
import {
  CategoryCycle,
  CategoryHasActiveChildren,
  CategoryParentMissing,
  CategoryParentRetired,
  categoryRetireGuard,
  CategoryTooDeep,
  checkCategorySave,
  DeviceModel,
  DictionaryTerm,
  DictionaryTermInvalid,
  ProductBrand,
  ProductCategory,
  refuseDictionaryTerm,
  RestoreDeviceModelUC,
  RestoreProductBrandUC,
  RestoreProductCategoryUC,
  type RetirableReference,
  RetireDeviceModelUC,
  RetireProductBrandUC,
  RetireProductCategoryUC,
  retireSelection,
} from '@r10c/business-ts-catalog-reference';
import { InvalidBody } from '@r10c/business-ts-common';
import { Effect } from 'effect';

/**
 * The operator-authored vocabulary is **read by anyone** — the storefront's
 * browse tree and the back office's classification are the same records —
 * and written only behind the entity's own permission.
 */
const vocabularyGuard = {
  read: { kind: 'public' },
  write: { kind: 'permission' },
} as const;

/**
 * The bulk bar's verb over a selection, one direction or the other. The wire
 * form is arrays, because a `Set` does not survive JSON; anything that is not
 * a selection is refused rather than defaulted, since the body decides which
 * rows a write touches. Each row reports its own outcome.
 */
const bulkStatus =
  <T extends RetirableReference>(
    entity: EntityConstructor<T>,
    retired: boolean,
    guard?: Parameters<typeof retireSelection<T>>[1]['guard'],
  ) =>
  (request: EntityApiRequest) =>
    Effect.gen(function* () {
      const selection = readWireSelection<T>(
        (request.payload as { readonly selection?: unknown }).selection,
      );
      if (!selection) {
        return yield* new InvalidBody({
          reason:
            'a bulk request carries a `selection` in `ids` or `matching` mode',
        });
      }
      const outcomes = yield* retireSelection(entity, {
        selection,
        retired,
        ...(guard === undefined ? {} : { guard }),
      });
      return {
        meta: { type: 'bulkOutcome', entity: envelopeEntityName(entity) },
        data: outcomes,
      };
    });

const retireDeviceModels = verbEndpoint(RetireDeviceModelUC, {
  handler: bulkStatus(DeviceModel, true),
});
const restoreDeviceModels = verbEndpoint(RestoreDeviceModelUC, {
  handler: bulkStatus(DeviceModel, false),
});
const retireBrands = verbEndpoint(RetireProductBrandUC, {
  handler: bulkStatus(ProductBrand, true),
});
const restoreBrands = verbEndpoint(RestoreProductBrandUC, {
  handler: bulkStatus(ProductBrand, false),
});
const retireCategories = verbEndpoint(RetireProductCategoryUC, {
  handler: bulkStatus(ProductCategory, true, categoryRetireGuard),
});
const restoreCategories = verbEndpoint(RestoreProductCategoryUC, {
  handler: bulkStatus(ProductCategory, false, categoryRetireGuard),
});

/**
 * The characteristic dictionary (ADR 0014), operator-authored. A term's
 * shape — a camelCase code, values only on an enum and at least one there, a
 * unit only on a number — is refused on every write, because a characteristic
 * resolving to it copies its type and the storefront tokenizes its values.
 */
export const dictionaryTermApi = defineEntityApi(
  DictionaryTerm,
  entityKey(DictionaryTerm, 'dictionary-term'),
  {
    verbs: ['list', 'get', 'create', 'update', 'delete'],
    guard: vocabularyGuard,
    prepare: (term: DictionaryTerm) => {
      const refused = refuseDictionaryTerm(term);
      return refused === undefined ? Effect.succeed(term) : Effect.fail(refused);
    },
    errors: [DictionaryTermInvalid],
  },
);

/**
 * The phones a product can fit (plan 1.17): operator-authored like a brand,
 * retired rather than deleted because a specification holds the bare id.
 */
export const deviceModelApi = defineEntityApi(
  DeviceModel,
  entityKey(DeviceModel, 'device-model'),
  {
    verbs: ['list', 'get', 'create', 'update', 'delete'],
    guard: vocabularyGuard,
    useCases: [retireDeviceModels, restoreDeviceModels],
  },
);

export const productBrandApi = defineEntityApi(
  ProductBrand,
  entityKey(ProductBrand, 'product-brand'),
  {
    verbs: ['list', 'get', 'create', 'update', 'delete'],
    guard: vocabularyGuard,
    useCases: [retireBrands, restoreBrands],
  },
);

/**
 * A category is saved only where the tree allows it (ADR 0062), and one with
 * an active child can be retired neither by the verb nor by a save that
 * writes `status` — the edit form's field is a second way to retire.
 */
export const productCategoryApi = defineEntityApi(
  ProductCategory,
  entityKey(ProductCategory, 'product-category'),
  {
    verbs: ['list', 'get', 'create', 'update', 'delete'],
    guard: vocabularyGuard,
    prepare: checkCategorySave,
    errors: [
      CategoryParentMissing,
      CategoryParentRetired,
      CategoryCycle,
      CategoryTooDeep,
      CategoryHasActiveChildren,
    ],
    useCases: [retireCategories, restoreCategories],
  },
);
