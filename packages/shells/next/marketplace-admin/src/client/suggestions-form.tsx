'use client';

import { loadUCFactory } from '@entifix/business';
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
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { Select } from '@entifix/react-controls/primitives';
import { entityQueryScope, useDataLoading } from '@entifix/react-integration';
import {
  ProductOffering,
  SUGGESTIONS_MAX,
} from '@r10c/business-ts-product-configuration-management';
import { useState } from 'react';

import { useMarketplaceAdminAdapters } from './marketplace-admin-context';

/** The name `set-suggestions` declares its form under. */
export const SUGGESTIONS_FORM = 'suggestions';

/** How many of the vendor's offerings the picker lists. */
export const SUGGESTION_PAGE = 200;

interface Row {
  readonly key: number;
  readonly offeringId: string;
}

/**
 * The ids a submit names: the rows that picked an offering, in order. A
 * repeated one is sent as picked, so the service's refusal names it rather
 * than the form quietly dropping it.
 */
export const suggestionsOf = (rows: readonly Row[]) =>
  rows.filter(row => row.offeringId !== '').map(row => row.offeringId);

/**
 * What `set-suggestions` asks for (ADR 0087): up to four of the vendor's
 * other offerings to suggest beside this one, in the order shown. No rows
 * clears them. Names the revision the vendor is looking at; a refusal is
 * shown by the dialog that holds the form.
 */
export function SuggestionsForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<ProductOffering>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const adapters = useMarketplaceAdminAdapters();
  const { isLoading, items } = useDataLoading<ProductOffering, CrudContext>({
    uc: loadUCFactory<ProductOffering>(),
    ctx: crudContextOf(adapters, 'productOfferingRest'),
    initialPageSize: SUGGESTION_PAGE,
    initialSorting: { 0: { property: 'name', type: 'asc' } },
    queryKey: [...entityQueryScope(ProductOffering), 'suggestions'],
  });
  // The ones already suggested, read by id: one may sort past the page above
  // and must still read as itself rather than as an empty row.
  const held = [...(record.suggestedOfferingIds ?? [])];
  const holding = useDataLoading<ProductOffering, CrudContext>({
    uc: loadUCFactory<ProductOffering>(),
    ctx: crudContextOf(adapters, 'productOfferingRest'),
    initialPageSize: Math.max(held.length, 1),
    enabled: held.length > 0,
    baseFiltering: {
      operator: 'and',
      values: [{ property: 'id', operator: 'in', values: held }],
    },
    queryKey: [...entityQueryScope(ProductOffering), 'suggestions', held],
  });
  const [rows, setRows] = useState<readonly Row[]>(() =>
    held.map((offeringId, key) => ({ key, offeringId })),
  );
  const [nextKey, setNextKey] = useState(rows.length);

  if (isLoading || holding.isLoading) {
    return (
      <form id={formId} onSubmit={event => event.preventDefault()}>
        <Text muted>{t('marketplaceAdmin.offering.suggestions.loading')}</Text>
      </form>
    );
  }

  const choices = [
    ...items,
    ...holding.items.filter(one => !items.some(listed => listed.id === one.id)),
  ].filter(one => one.id !== record.id);

  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          offeringIds: suggestionsOf(rows),
          ...(record.revision === undefined
            ? {}
            : { revision: record.revision }),
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('marketplaceAdmin.offering.suggestions.hint')}</Text>
        <ol className="m-0 flex list-none flex-col gap-xs p-0">
          {rows.map((row, at) => {
            const position = at + 1;
            const selectId = `${formId}-suggestion-${String(row.key)}`;
            return (
              <li key={row.key}>
                <Cluster gap="s" align="end">
                  <Stack gap="3xs">
                    <label
                      htmlFor={selectId}
                      className="text-step--1 font-semibold"
                    >
                      {translateKey(
                        'entity:product-offering.fields.suggestedOfferingIds',
                      )}
                    </label>
                    <Select
                      id={selectId}
                      value={row.offeringId}
                      onChange={event => {
                        const offeringId = event.currentTarget.value;
                        setRows(current =>
                          current.map(one =>
                            one.key === row.key ? { ...one, offeringId } : one,
                          ),
                        );
                      }}
                    >
                      <option value="">
                        {t('marketplaceAdmin.offering.suggestions.pick')}
                      </option>
                      {choices.map(one => (
                        <option key={String(one.id)} value={String(one.id)}>
                          {one.name}
                        </option>
                      ))}
                      {row.offeringId === '' ||
                      choices.some(
                        one => String(one.id) === row.offeringId,
                      ) ? null : (
                        <option value={row.offeringId}>
                          {t('marketplaceAdmin.offering.suggestions.missing', {
                            name: row.offeringId,
                          })}
                        </option>
                      )}
                    </Select>
                  </Stack>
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
                    {t('marketplaceAdmin.offering.suggestions.remove', {
                      position,
                    })}
                  </Button>
                </Cluster>
              </li>
            );
          })}
        </ol>
        {rows.length < SUGGESTIONS_MAX ? (
          <Cluster>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setRows(current => [
                  ...current,
                  { key: nextKey, offeringId: '' },
                ]);
                setNextKey(key => key + 1);
              }}
            >
              {t('marketplaceAdmin.offering.suggestions.add')}
            </Button>
          </Cluster>
        ) : null}
      </Stack>
    </form>
  );
}
