import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  DictionaryTerm,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import { ProductSpecification } from '@r10c/business-ts-product-configuration-management';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import {
  categoryTrail,
  CHARACTERISTICS_FORM,
  CharacteristicsForm,
  characteristicsPayloadOf,
  draftOf,
  withTerm,
} from './characteristics-form.js';
import type { MarketplaceAdminAdapters } from './client-types.js';
import { MarketplaceAdminAdaptersProvider } from './marketplace-admin-context/marketplace-admin-context.js';

const thread = Object.assign(new DictionaryTerm('threadDesignation', 'enum'), {
  id: 'term-thread',
  label: { es: 'Rosca', en: 'Thread' },
  values: ['M6', 'M8'],
  appliesToCategories: ['c-fasteners'],
});
const power = Object.assign(new DictionaryTerm('power', 'number'), {
  id: 'term-power',
  label: { es: 'Potencia' },
  unit: 'W',
  appliesToCategories: ['c-charging'],
});
const material = Object.assign(new DictionaryTerm('material', 'enum'), {
  id: 'term-material',
  label: { es: 'Material' },
  values: ['Acero'],
});
const categories = [
  Object.assign(new ProductCategory('fasteners', { es: 'Fijación' }), {
    id: 'c-fasteners',
  }),
  Object.assign(new ProductCategory('screws', { es: 'Tornillos' }), {
    id: 'c-screws',
    parentId: 'c-fasteners',
  }),
];

const screwSpec = (characteristics?: ProductSpecification['characteristics']) =>
  Object.assign(new ProductSpecification('P-1', 'Tornillo'), {
    id: 'spec-1',
    categoryId: 'c-screws',
    lifecycleStatus: 'in-design' as const,
    revision: 2,
    ...(characteristics === undefined ? {} : { characteristics }),
  });

const renderForm = (record: ProductSpecification, submit = vi.fn()) => {
  const adapters: MarketplaceAdminAdapters = {
    ...createClientAdapters(),
    dictionaryTermRest: Context.make(
      EntityRepositoryTag,
      makeInMemoryEntityRepository([thread, power, material] as Entity[]),
    ),
    productCategoryRest: Context.make(
      EntityRepositoryTag,
      makeInMemoryEntityRepository(categories as Entity[]),
    ),
  };
  render(
    <EntifixQueryProvider>
      <MarketplaceAdminAdaptersProvider adapters={adapters}>
        <CharacteristicsForm record={record} formId="c-form" submit={submit} />
        <button type="submit" form="c-form">
          Send
        </button>
      </MarketplaceAdminAdaptersProvider>
    </EntifixQueryProvider>,
  );
  return submit;
};

describe('the characteristics designer helpers', () => {
  it('is the form set-characteristics names', () => {
    expect(CHARACTERISTICS_FORM).toBe('characteristics');
  });

  it('walks a category up its tree, and stops at a loop', () => {
    expect(categoryTrail(categories, 'c-screws')).toEqual([
      'c-screws',
      'c-fasteners',
    ]);
    expect(categoryTrail(categories, undefined)).toEqual([]);
    const looped = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(categoryTrail(looped, 'a')).toEqual(['a', 'b']);
  });

  it('takes a term’s code, label, type and values, and keeps the vendor’s text without one', () => {
    const own = draftOf(
      { code: 'acabado', label: 'Acabado', valueType: 'number', unit: 'mm' },
      0,
    );
    const termed = withTerm(own, thread, 'en');
    expect(termed).toMatchObject({
      termId: 'term-thread',
      code: 'threadDesignation',
      label: 'Thread',
      valueType: 'enum',
      choices: 'M6, M8',
      unit: '',
    });
    expect(withTerm(termed, undefined, 'en')).toMatchObject({
      termId: '',
      code: 'threadDesignation',
    });
  });

  it('sends the filled rows, each saying only what applies to its type', () => {
    expect(
      characteristicsPayloadOf([
        {
          ...draftOf(
            {
              code: ' rosca ',
              label: 'Rosca',
              valueType: 'enum',
              termId: 't',
              choices: ' M6 ',
              required: true,
            },
            0,
          ),
        },
        draftOf(
          { code: 'largo', label: 'Largo', valueType: 'number', unit: ' mm ' },
          1,
        ),
        draftOf(
          {
            code: 'peso',
            label: 'Peso',
            valueType: 'number',
            termId: 't-p',
            unit: 'g',
          },
          2,
        ),
        draftOf(
          { code: 'nota', label: 'Nota', valueType: 'string', choices: 'x' },
          3,
        ),
        draftOf({ code: 'vacia', label: 'Vacía', valueType: 'enum' }, 4),
        draftOf({ code: ' ', label: ' ', valueType: 'string' }, 5),
      ]),
    ).toEqual([
      {
        code: 'rosca',
        label: 'Rosca',
        valueType: 'enum',
        termId: 't',
        choices: 'M6',
        required: true,
      },
      { code: 'largo', label: 'Largo', valueType: 'number', unit: 'mm' },
      { code: 'peso', label: 'Peso', valueType: 'number', termId: 't-p' },
      { code: 'nota', label: 'Nota', valueType: 'string' },
      { code: 'vacia', label: 'Vacía', valueType: 'enum' },
    ]);
  });
});

describe('CharacteristicsForm', () => {
  it('offers no more rows once twenty are declared', async () => {
    renderForm(
      screwSpec(
        Array.from({ length: 20 }, (_, index) => ({
          code: `c${String(index)}`,
          label: `C ${String(index)}`,
          valueType: 'string' as const,
        })),
      ),
    );
    expect(await screen.findAllByTestId('characteristic-row')).toHaveLength(20);
    expect(screen.queryByRole('button', { name: /Agregar|Add/ })).toBeNull();
  });

  it('sends nothing while the dictionary loads', () => {
    const submit = renderForm(screwSpec());
    fireEvent.submit(document.getElementById('c-form') as HTMLFormElement);
    expect(submit).not.toHaveBeenCalled();
  });

  it('offers the terms that apply to the version’s category, and sends what was declared', async () => {
    const user = userEvent.setup();
    const submit = renderForm(screwSpec());

    expect(
      await screen.findByTestId('characteristics-none'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Agregar|Add/ }));
    const [term] = screen.getAllByRole('combobox');
    const options = Array.from((term as HTMLSelectElement).options).map(
      one => one.value,
    );
    // Thread applies to the screws' parent, material everywhere; power is a
    // charger's, so it is not offered.
    expect(options).toEqual(['', 'term-material', 'term-thread']);
    await user.selectOptions(term as HTMLSelectElement, 'term-thread');

    await user.click(screen.getByRole('button', { name: /Agregar|Add/ }));
    const labels = screen.getAllByRole('textbox');
    await user.type(labels.at(-2) as HTMLElement, 'Acabado');
    await user.type(labels.at(-1) as HTMLElement, 'acabado');
    const types = screen.getAllByRole('combobox');
    await user.selectOptions(types.at(-1) as HTMLSelectElement, 'number');
    const unit = screen.getAllByRole('textbox').at(-1) as HTMLElement;
    await user.type(unit, 'mm');
    const [, required] = screen.getAllByRole('checkbox');
    await user.click(required as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      characteristics: [
        expect.objectContaining({
          code: 'threadDesignation',
          valueType: 'enum',
          termId: 'term-thread',
          choices: 'M6, M8',
        }),
        {
          code: 'acabado',
          label: 'Acabado',
          valueType: 'number',
          unit: 'mm',
          required: true,
        },
      ],
      revision: 2,
    });
  });

  it('edits and removes a stored row, choices and all', async () => {
    const user = userEvent.setup();
    const submit = renderForm(
      Object.assign(
        screwSpec([
          { code: 'tono', label: 'Tono', valueType: 'enum', choices: 'Rojo' },
        ]),
        { revision: undefined },
      ),
    );

    const choices = await screen.findByDisplayValue('Rojo');
    await user.type(choices, ', Azul');
    const code = screen.getByDisplayValue('tono');
    await user.clear(code);
    await user.type(code, 'color');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenLastCalledWith({
      characteristics: [
        {
          code: 'color',
          label: 'Tono',
          valueType: 'enum',
          choices: 'Rojo, Azul',
        },
      ],
    });

    await user.click(screen.getByRole('button', { name: /Quitar|Remove/ }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenLastCalledWith({ characteristics: [] });
  });
});
