'use client';

import { loadUCFactory } from '@entifix/business';
import type { Locale } from '@entifix/core';
import {
  type CrudContext,
  crudContextOf,
  type EntityVerbFormProps,
} from '@entifix/next-shell';
import {
  Button,
  Cluster,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { Select, TextInput } from '@entifix/react-controls/primitives';
import { entityQueryScope, useDataLoading } from '@entifix/react-integration';
import {
  DictionaryTerm,
  ProductCategory,
  termAppliesTo,
  termLabel,
} from '@r10c/business-ts-catalog-reference';
import type { ProductSpecification } from '@r10c/business-ts-product-configuration-management';
import {
  type Characteristic,
  CHARACTERISTIC_VALUE_TYPES,
  type CharacteristicValueType,
  MAX_CHARACTERISTICS,
} from '@r10c/business-ts-sales-vocabulary';
import { useState } from 'react';

import { useMarketplaceAdminAdapters } from './marketplace-admin-context';

export const CHARACTERISTICS_FORM = 'characteristics';

/** The dictionary and the category tree are small: one page each. */
export const VOCABULARY_PAGE = 200;

/** One row of the designer, as a person edits it. */
export interface CharacteristicDraft {
  readonly key: number;
  readonly termId: string;
  readonly code: string;
  readonly label: string;
  readonly valueType: CharacteristicValueType;
  readonly choices: string;
  readonly unit: string;
  readonly required: boolean;
}

/** A stored characteristic as a row of the designer. */
export const draftOf = (
  row: Characteristic,
  key: number,
): CharacteristicDraft => ({
  key,
  termId: row.termId ?? '',
  code: row.code,
  label: row.label,
  valueType: row.valueType,
  choices: row.choices ?? '',
  unit: row.unit ?? '',
  required: row.required === true,
});

/**
 * A row resolved to a dictionary term: the term's code, its label in the
 * designer's language, its type and every value it holds — narrowed by
 * deleting choices, never widened (ADR 0014). No term makes it the vendor's
 * own again, keeping what they typed.
 */
export const withTerm = (
  row: CharacteristicDraft,
  term:
    | Pick<DictionaryTerm, 'id' | 'code' | 'label' | 'valueType' | 'values'>
    | undefined,
  locale: Locale,
): CharacteristicDraft =>
  term === undefined
    ? { ...row, termId: '' }
    : {
        ...row,
        termId: String(term.id),
        code: term.code,
        label: termLabel(term, locale),
        valueType: term.valueType,
        choices: term.values.join(', '),
        unit: '',
      };

/** What `set-characteristics` is sent: the rows, blanks left out. */
export const characteristicsPayloadOf = (
  rows: readonly CharacteristicDraft[],
): Characteristic[] =>
  rows
    .filter(row => row.code.trim() !== '' || row.label.trim() !== '')
    .map(row => ({
      code: row.code.trim(),
      label: row.label.trim(),
      valueType: row.valueType,
      ...(row.termId === '' ? {} : { termId: row.termId }),
      ...(row.valueType === 'enum' && row.choices.trim() !== ''
        ? { choices: row.choices.trim() }
        : {}),
      ...(row.valueType === 'number' &&
      row.termId === '' &&
      row.unit.trim() !== ''
        ? { unit: row.unit.trim() }
        : {}),
      ...(row.required ? { required: true } : {}),
    }));

/** The category and every one above it, by id, for `termAppliesTo`. */
export const categoryTrail = (
  categories: readonly Pick<ProductCategory, 'id' | 'parentId'>[],
  categoryId: string | undefined,
): string[] => {
  const parentOf = new Map(
    categories.map(one => [String(one.id), one.parentId] as const),
  );
  const trail: string[] = [];
  let current = categoryId;
  while (current !== undefined && !trail.includes(current)) {
    trail.push(current);
    current = parentOf.get(current);
  }
  return trail;
};

const blank = (key: number): CharacteristicDraft => ({
  key,
  termId: '',
  code: '',
  label: '',
  valueType: 'string',
  choices: '',
  unit: '',
  required: false,
});

/**
 * The specification designer's characteristics (ADR 0014, ADR 0079 §5): what
 * a product of this version has, each resolved to a dictionary term that
 * applies to its category or declared as the vendor's own. Offered only while
 * the version is in design; a release freezes them.
 */
export function CharacteristicsForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<ProductSpecification>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const adapters = useMarketplaceAdminAdapters();
  const terms = useDataLoading<DictionaryTerm, CrudContext>({
    uc: loadUCFactory<DictionaryTerm>(),
    ctx: crudContextOf(adapters, 'dictionaryTermRest'),
    initialPageSize: VOCABULARY_PAGE,
    initialSorting: { 0: { property: 'code', type: 'asc' } },
    queryKey: [...entityQueryScope(DictionaryTerm), 'designer'],
  });
  const categories = useDataLoading<ProductCategory, CrudContext>({
    uc: loadUCFactory<ProductCategory>(),
    ctx: crudContextOf(adapters, 'productCategoryRest'),
    initialPageSize: VOCABULARY_PAGE,
    queryKey: [...entityQueryScope(ProductCategory), 'designer'],
  });
  const [rows, setRows] = useState<readonly CharacteristicDraft[]>(() =>
    (record.characteristics ?? []).map(draftOf),
  );
  const [nextKey, setNextKey] = useState(rows.length);
  const update = (
    key: number,
    change: (row: CharacteristicDraft) => CharacteristicDraft,
  ) =>
    setRows(current =>
      current.map(row => (row.key === key ? change(row) : row)),
    );

  if (terms.isLoading || categories.isLoading) {
    return (
      <form id={formId} onSubmit={event => event.preventDefault()}>
        <Text muted>
          {t('marketplaceAdmin.product.characteristics.loading')}
        </Text>
      </form>
    );
  }

  const trail = categoryTrail(categories.items, record.categoryId);
  const offered = terms.items.filter(term => termAppliesTo(term, trail));
  const field = (key: string) =>
    translateKey(`entity:characteristic.fields.${key}`);

  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          characteristics: characteristicsPayloadOf(rows),
          ...(record.revision === undefined
            ? {}
            : { revision: record.revision }),
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('marketplaceAdmin.product.characteristics.hint')}</Text>
        {rows.length === 0 ? (
          <Text data-testid="characteristics-none">
            {t('marketplaceAdmin.product.characteristics.none')}
          </Text>
        ) : null}
        <ol className="m-0 flex list-none flex-col gap-s p-0">
          {rows.map((row, index) => {
            const position = String(index + 1);
            const id = (part: string) => `${formId}-${part}-${String(row.key)}`;
            const termed = row.termId !== '';
            return (
              <li key={row.key} data-testid="characteristic-row">
                <fieldset className="m-0 flex flex-col gap-2xs border-0 p-0">
                  <legend className="text-step--1 font-semibold">
                    {t('marketplaceAdmin.product.characteristics.row', {
                      position,
                    })}
                  </legend>
                  <Cluster gap="s" align="end">
                    <Stack gap="3xs">
                      <label htmlFor={id('term')} className="text-step--1">
                        {field('termId')}
                      </label>
                      <Select
                        id={id('term')}
                        value={row.termId}
                        onChange={event => {
                          const chosen = event.currentTarget.value;
                          update(row.key, current =>
                            withTerm(
                              current,
                              offered.find(one => String(one.id) === chosen),
                              locale,
                            ),
                          );
                        }}
                      >
                        <option value="">
                          {t('marketplaceAdmin.product.characteristics.own')}
                        </option>
                        {offered.map(term => (
                          <option key={String(term.id)} value={String(term.id)}>
                            {termLabel(term, locale)}
                          </option>
                        ))}
                      </Select>
                    </Stack>
                    <Stack gap="3xs">
                      <label htmlFor={id('label')} className="text-step--1">
                        {field('label')}
                      </label>
                      <TextInput
                        id={id('label')}
                        value={row.label}
                        onChange={event => {
                          const label = event.currentTarget.value;
                          update(row.key, current => ({ ...current, label }));
                        }}
                      />
                    </Stack>
                    <Stack gap="3xs">
                      <label htmlFor={id('code')} className="text-step--1">
                        {field('code')}
                      </label>
                      <TextInput
                        id={id('code')}
                        value={row.code}
                        readOnly={termed}
                        onChange={event => {
                          const code = event.currentTarget.value;
                          update(row.key, current => ({ ...current, code }));
                        }}
                      />
                    </Stack>
                    <Stack gap="3xs">
                      <label htmlFor={id('type')} className="text-step--1">
                        {field('valueType')}
                      </label>
                      <Select
                        id={id('type')}
                        value={row.valueType}
                        disabled={termed}
                        onChange={event => {
                          const valueType = event.currentTarget
                            .value as CharacteristicValueType;
                          update(row.key, current => ({
                            ...current,
                            valueType,
                          }));
                        }}
                      >
                        {CHARACTERISTIC_VALUE_TYPES.map(type => (
                          <option key={type} value={type}>
                            {translateKey(
                              `entity:characteristic.values.valueType.${type}`,
                            )}
                          </option>
                        ))}
                      </Select>
                    </Stack>
                  </Cluster>
                  <Cluster gap="s" align="end">
                    {row.valueType === 'enum' ? (
                      <Stack gap="3xs">
                        <label htmlFor={id('choices')} className="text-step--1">
                          {field('choices')}
                        </label>
                        <TextInput
                          id={id('choices')}
                          value={row.choices}
                          onChange={event => {
                            const choices = event.currentTarget.value;
                            update(row.key, current => ({
                              ...current,
                              choices,
                            }));
                          }}
                        />
                      </Stack>
                    ) : null}
                    {row.valueType === 'number' && !termed ? (
                      <Stack gap="3xs">
                        <label htmlFor={id('unit')} className="text-step--1">
                          {field('unit')}
                        </label>
                        <TextInput
                          id={id('unit')}
                          value={row.unit}
                          onChange={event => {
                            const unit = event.currentTarget.value;
                            update(row.key, current => ({ ...current, unit }));
                          }}
                        />
                      </Stack>
                    ) : null}
                    <label className="flex min-h-6 items-center gap-2xs">
                      <input
                        type="checkbox"
                        className="size-6"
                        checked={row.required}
                        onChange={event => {
                          const required = event.currentTarget.checked;
                          update(row.key, current => ({
                            ...current,
                            required,
                          }));
                        }}
                      />
                      <span>{field('required')}</span>
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setRows(current =>
                          current.filter(one => one.key !== row.key),
                        )
                      }
                    >
                      {t('marketplaceAdmin.product.characteristics.remove', {
                        position,
                      })}
                    </Button>
                  </Cluster>
                </fieldset>
              </li>
            );
          })}
        </ol>
        {rows.length < MAX_CHARACTERISTICS ? (
          <Cluster>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setRows(current => [...current, blank(nextKey)]);
                setNextKey(key => key + 1);
              }}
            >
              {t('marketplaceAdmin.product.characteristics.add')}
            </Button>
          </Cluster>
        ) : null}
      </Stack>
    </form>
  );
}
