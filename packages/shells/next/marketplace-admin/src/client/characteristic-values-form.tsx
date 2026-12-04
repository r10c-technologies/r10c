'use client';

import { loadUCFactory } from '@entifix/business';
import {
  describeFields,
  type EntityDraft,
  type EntityFieldDescriptor,
  type FieldSpec,
  type Locale,
} from '@entifix/core';
import {
  type CrudContext,
  crudContextOf,
  type EntityVerbFormProps,
} from '@entifix/next-shell';
import {
  EntityForm,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import {
  entityQueryScope,
  useDataLoading,
  useEntityForm,
} from '@entifix/react-integration';
import { DictionaryTerm, termLabel } from '@r10c/business-ts-catalog-reference';
import {
  ProductOffering,
  ProductSpecification,
} from '@r10c/business-ts-product-configuration-management';
import {
  type Characteristic,
  type CharacteristicValue,
  choicesOf,
} from '@r10c/business-ts-sales-vocabulary';
import { useMemo } from 'react';

import { VOCABULARY_PAGE } from './characteristics-form';
import { useMarketplaceAdminAdapters } from './marketplace-admin-context';

/** The name `set-characteristic-values` declares its form under. */
export const CHARACTERISTIC_VALUES_FORM = 'characteristic-values';

/** Where a yes/no characteristic's two answers are worded. */
export const BOOLEAN_LABELS =
  'r10c:marketplaceAdmin.offering.characteristicValues.boolean';

type Phrase = (key: string, values: Record<string, string>) => string;

/**
 * A characteristic as one field of the form, by its code (entifix ADR 0035).
 * A dictionary term names it in the reader's language and states its unit; a
 * vendor's own keeps the label and unit it was declared with. A yes/no is a
 * choice of two rather than a checkbox, because an unticked box cannot say
 * "not stated". Required is said, not enforced: a value may be saved before
 * the rest are known, and publishing is what refuses one missing.
 */
export const fieldSpecOf = (
  row: Characteristic,
  terms: readonly Pick<DictionaryTerm, 'id' | 'label' | 'code' | 'unit'>[],
  locale: Locale,
  phrase: Phrase,
): FieldSpec => {
  const term = terms.find(one => String(one.id) === row.termId);
  const named = term === undefined ? row.label : termLabel(term, locale);
  const unit = term === undefined ? row.unit : term.unit;
  const measured =
    row.valueType === 'number' && unit !== undefined && unit !== ''
      ? phrase('withUnit', { label: named, unit })
      : named;
  const label =
    row.required === true
      ? phrase('requiredToPublish', { label: measured })
      : measured;
  switch (row.valueType) {
    case 'enum':
      return {
        name: row.code,
        type: 'enum',
        label,
        enumValues: choicesOf(row.choices),
      };
    case 'boolean':
      return {
        name: row.code,
        type: 'enum',
        label,
        enumValues: ['true', 'false'],
        enumLabelKey: BOOLEAN_LABELS,
      };
    default:
      return { name: row.code, type: row.valueType, label };
  }
};

/**
 * What `set-characteristic-values` is sent: a value for every characteristic
 * the pinned version declares, blank where none is stated — the service drops
 * a blank. A value for a code the version no longer declares is not sent, so
 * re-pinning cleans it up on the next save.
 */
export const characteristicValuesPayloadOf = (
  rows: readonly Pick<Characteristic, 'code'>[],
  draft: EntityDraft,
): CharacteristicValue[] =>
  rows.map(({ code }) => {
    const value = draft[code];
    return { code, value: typeof value === 'string' ? value.trim() : '' };
  });

/** What the offering holds, as the form seeds it. */
export const valuesMapOf = (
  values: readonly CharacteristicValue[] | undefined,
): Record<string, string> =>
  Object.fromEntries((values ?? []).map(({ code, value }) => [code, value]));

/**
 * What an offering has for each characteristic its pinned specification
 * version declares (ADR 0014): one field per characteristic, drawn from the
 * version's rows rather than from any class, since what a vendor declared is
 * data. Names the revision the vendor read.
 */
export function CharacteristicValuesForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<ProductOffering>) {
  const t = useT('r10c');
  const adapters = useMarketplaceAdminAdapters();
  const pinned = record.specificationId;
  const specification = useDataLoading<ProductSpecification, CrudContext>({
    uc: loadUCFactory<ProductSpecification>(),
    ctx: crudContextOf(adapters, 'productRest'),
    initialPageSize: 1,
    enabled: pinned !== '',
    baseFiltering: {
      operator: 'and',
      values: [{ property: 'id', operator: 'eq', value: pinned }],
    },
    queryKey: [...entityQueryScope(ProductSpecification), 'pinned', pinned],
  });
  const terms = useDataLoading<DictionaryTerm, CrudContext>({
    uc: loadUCFactory<DictionaryTerm>(),
    ctx: crudContextOf(adapters, 'dictionaryTermRest'),
    initialPageSize: VOCABULARY_PAGE,
    initialSorting: { 0: { property: 'code', type: 'asc' } },
    queryKey: [...entityQueryScope(DictionaryTerm), 'designer'],
  });

  const message = (key: string) => (
    <form id={formId} onSubmit={event => event.preventDefault()}>
      <Text muted>
        {t(`marketplaceAdmin.offering.characteristicValues.${key}`)}
      </Text>
    </form>
  );
  if (pinned === '') return message('noSpecification');
  if (specification.isLoading || terms.isLoading) return message('loading');
  const rows = specification.items[0]?.characteristics ?? [];
  if (rows.length === 0) return message('none');

  return (
    <ValuesFields
      record={record}
      formId={formId}
      submit={submit}
      rows={rows}
      terms={terms.items}
    />
  );
}

/**
 * The fields themselves, mounted once the version and the dictionary are in:
 * the form seeds its draft once, from the descriptors it is first handed.
 */
function ValuesFields({
  record,
  formId,
  submit,
  rows,
  terms,
}: EntityVerbFormProps<ProductOffering> & {
  readonly rows: readonly Characteristic[];
  readonly terms: readonly DictionaryTerm[];
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const descriptors = useMemo<EntityFieldDescriptor[]>(
    () =>
      describeFields(
        rows.map(row =>
          fieldSpecOf(row, terms, locale, (key, values) =>
            t(`marketplaceAdmin.offering.characteristicValues.${key}`, values),
          ),
        ),
      ),
    [rows, terms, locale, t],
  );
  const form = useEntityForm<ProductOffering>({
    descriptors,
    entity: valuesMapOf(record.characteristicValues),
    translateKey,
    onSubmit: draft => {
      submit({
        values: characteristicValuesPayloadOf(rows, draft),
        ...(record.revision === undefined ? {} : { revision: record.revision }),
      });
    },
  });

  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        void form.submit();
      }}
    >
      <Stack gap="s">
        <Text muted>
          {t('marketplaceAdmin.offering.characteristicValues.hint')}
        </Text>
        <EntityForm<ProductOffering>
          entityConstructor={ProductOffering}
          descriptors={descriptors}
          mode="edit"
          embedded
          values={form.values}
          onFieldChange={form.setField}
          errors={form.errors}
          formError={form.formError}
        />
      </Stack>
    </form>
  );
}
