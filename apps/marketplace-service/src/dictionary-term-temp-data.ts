import {
  SAMPLE_CATEGORY_IDS,
  SAMPLE_TERMS,
  sampleTermId,
} from '@r10c/utils-ts-fleet';

/**
 * The starter characteristic vocabulary, in the entity wire shape so it can be
 * inserted verbatim and read back through the entifix deserializer — the
 * sample stores' `SAMPLE_TERMS`, so a seeded characteristic and the term it
 * resolves to are declared beside each other
 * ([ADR 0014](../../../docs/adr/0014-entity-specifications-and-the-characteristic-dictionary.md)).
 */
export const dictionaryTermTempData = SAMPLE_TERMS.map(term => ({
  id: sampleTermId(term.code),
  code: term.code,
  label: { ...term.label },
  valueType: term.valueType,
  values: [...(term.values ?? [])],
  ...(term.unit === undefined ? {} : { unit: term.unit }),
  ...(term.appliesTo === undefined
    ? {}
    : {
        appliesToCategories: term.appliesTo.map(key => {
          const id = SAMPLE_CATEGORY_IDS[key];
          if (id === undefined) throw new Error(`No sample category '${key}'`);
          return id;
        }),
      }),
}));
