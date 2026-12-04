import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { characteristicRowOf } from '@r10c/business-ts-catalog-contracts';
import { DictionaryTerm } from '@r10c/business-ts-catalog-reference';
import {
  ProductOffering,
  ProductSpecification,
} from '@r10c/business-ts-product-configuration-management';
import type { Characteristic } from '@r10c/business-ts-sales-vocabulary';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import {
  BOOLEAN_LABELS,
  CHARACTERISTIC_VALUES_FORM,
  CharacteristicValuesForm,
  characteristicValuesPayloadOf,
  fieldSpecOf,
  valuesMapOf,
} from './characteristic-values-form.js';
import type { MarketplaceAdminAdapters } from './client-types.js';
import { MarketplaceAdminAdaptersProvider } from './marketplace-admin-context/marketplace-admin-context.js';

const length = Object.assign(new DictionaryTerm('length', 'number'), {
  id: 'term-length',
  label: { es: 'Largo', en: 'Length' },
  unit: 'mm',
});

const ROWS: Characteristic[] = [
  {
    code: 'length',
    label: 'Largo',
    valueType: 'number',
    termId: 'term-length',
    required: true,
  },
  { code: 'tono', label: 'Tono', valueType: 'enum', choices: 'Rojo, Azul' },
  { code: 'galvanizado', label: 'Galvanizado', valueType: 'boolean' },
  { code: 'nota', label: 'Nota', valueType: 'string' },
];

const spec = (rows: Characteristic[] | undefined) =>
  Object.assign(new ProductSpecification('P-1', 'Tornillo'), {
    id: 'spec-1',
    ...(rows === undefined
      ? {}
      : { characteristics: rows.map(characteristicRowOf) }),
  });

const offering = (patch: Partial<ProductOffering> = {}) =>
  Object.assign(new ProductOffering('Tornillo M8', 'spec-1'), {
    id: 'off-1',
    revision: 3,
    ...patch,
  });

const renderForm = (
  record: ProductOffering,
  specifications: ProductSpecification[] = [spec(ROWS)],
  submit = vi.fn(),
) => {
  const adapters: MarketplaceAdminAdapters = {
    ...createClientAdapters(),
    productRest: Context.make(
      EntityRepositoryTag,
      makeInMemoryEntityRepository(specifications as Entity[]),
    ),
    dictionaryTermRest: Context.make(
      EntityRepositoryTag,
      makeInMemoryEntityRepository([length] as Entity[]),
    ),
  };
  render(
    <EntifixQueryProvider>
      <MarketplaceAdminAdaptersProvider adapters={adapters}>
        <CharacteristicValuesForm
          record={record}
          formId="v-form"
          submit={submit}
        />
        <button type="submit" form="v-form">
          Send
        </button>
      </MarketplaceAdminAdaptersProvider>
    </EntifixQueryProvider>,
  );
  return submit;
};

const phrase = (key: string, values: Record<string, string>) =>
  `${key}:${Object.values(values).join('|')}`;

describe('the characteristic values helpers', () => {
  it('is the form set-characteristic-values names', () => {
    expect(CHARACTERISTIC_VALUES_FORM).toBe('characteristic-values');
  });

  it('names a field by its term in the reader’s language, with the term’s unit', () => {
    expect(
      fieldSpecOf(ROWS[0] as Characteristic, [length], 'en', phrase),
    ).toEqual({
      name: 'length',
      type: 'number',
      label: 'requiredToPublish:withUnit:Length|mm',
    });
  });

  it('keeps a vendor’s own label and unit, and a number without one as it is', () => {
    expect(
      fieldSpecOf(
        { code: 'peso', label: 'Peso', valueType: 'number', unit: 'g' },
        [],
        'es',
        phrase,
      ),
    ).toMatchObject({ label: 'withUnit:Peso|g' });
    expect(
      fieldSpecOf(
        { code: 'n', label: 'N', valueType: 'number' },
        [],
        'es',
        phrase,
      ),
    ).toMatchObject({ label: 'N', type: 'number' });
  });

  it('offers an enum’s choices, and a yes/no as a choice of two', () => {
    expect(fieldSpecOf(ROWS[1] as Characteristic, [], 'es', phrase)).toEqual({
      name: 'tono',
      type: 'enum',
      label: 'Tono',
      enumValues: ['Rojo', 'Azul'],
    });
    expect(fieldSpecOf(ROWS[2] as Characteristic, [], 'es', phrase)).toEqual({
      name: 'galvanizado',
      type: 'enum',
      label: 'Galvanizado',
      enumValues: ['true', 'false'],
      enumLabelKey: BOOLEAN_LABELS,
    });
  });

  it('sends a value for every declared code, blank where none is stated', () => {
    expect(
      characteristicValuesPayloadOf(
        [{ code: 'a' }, { code: 'b' }, { code: 'c' }],
        {
          a: ' 12 ',
          b: [{ not: 'a value' }],
          z: 'stale',
        },
      ),
    ).toEqual([
      { code: 'a', value: '12' },
      { code: 'b', value: '' },
      { code: 'c', value: '' },
    ]);
  });

  it('seeds from what the offering holds', () => {
    expect(valuesMapOf(undefined)).toEqual({});
    expect(valuesMapOf([{ code: 'a', value: '1' }])).toEqual({ a: '1' });
  });
});

describe('CharacteristicValuesForm', () => {
  it('says so when the offering pins no specification, and sends nothing', () => {
    const submit = renderForm(offering({ specificationId: '' }));
    expect(screen.getByText(/no fija|pins no/)).toBeInTheDocument();
    fireEvent.submit(document.getElementById('v-form') as HTMLFormElement);
    expect(submit).not.toHaveBeenCalled();
  });

  it('sends nothing while the specification loads', () => {
    const submit = renderForm(offering());
    fireEvent.submit(document.getElementById('v-form') as HTMLFormElement);
    expect(submit).not.toHaveBeenCalled();
  });

  it('says so when the version declares no characteristics', async () => {
    renderForm(offering(), [spec(undefined)]);
    expect(
      await screen.findByText(
        /no declara características|declares no characteristics/,
      ),
    ).toBeInTheDocument();
  });

  it('draws a field per characteristic and sends what was stated', async () => {
    const user = userEvent.setup();
    const submit = renderForm(
      offering({ characteristicValues: [{ code: 'nota', value: 'Fina' }] }),
    );

    const lengthField = await screen.findByLabelText(/Largo \(mm\)/);
    await user.type(lengthField, '50');
    await user.selectOptions(screen.getByLabelText('Tono'), 'Azul');
    await user.selectOptions(screen.getByLabelText('Galvanizado'), 'true');
    expect(screen.getByDisplayValue('Fina')).toBeInTheDocument();
    // jsdom cannot check a filled number input's step (its `Decimal` is
    // missing), so the submit is fired rather than requested.
    fireEvent.submit(document.getElementById('v-form') as HTMLFormElement);

    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit).toHaveBeenCalledWith({
      values: [
        { code: 'length', value: '50' },
        { code: 'tono', value: 'Azul' },
        { code: 'galvanizado', value: 'true' },
        { code: 'nota', value: 'Fina' },
      ],
      revision: 3,
    });
  });

  it('names no revision when the record carries none', async () => {
    const user = userEvent.setup();
    const submit = renderForm(offering({ revision: undefined }));
    await screen.findByLabelText(/Largo \(mm\)/);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenCalledWith({
      values: ROWS.map(({ code }) => ({ code, value: '' })),
    });
  });
});
