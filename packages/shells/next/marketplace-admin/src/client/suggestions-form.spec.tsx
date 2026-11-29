import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { ProductOffering } from '@r10c/business-ts-product-configuration-management';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { MarketplaceAdminAdapters } from './client-types.js';
import { MarketplaceAdminAdaptersProvider } from './marketplace-admin-context/marketplace-admin-context.js';
import {
  SUGGESTIONS_FORM,
  SuggestionsForm,
  suggestionsOf,
} from './suggestions-form.js';

const piece = (id: string, name: string, overrides = {}) =>
  Object.assign(new ProductOffering(name, 'spec-1'), { id, ...overrides });

const kase = (overrides = {}) => piece('case', 'Funda', overrides);
const film = piece('film', 'Protector');
const charger = piece('charger', 'Cargador');

const LABEL = 'Se sugiere con';

const renderForm = (record: ProductOffering, submit = vi.fn()) => {
  const adapters: MarketplaceAdminAdapters = {
    ...createClientAdapters(),
    productOfferingRest: Context.make(
      EntityRepositoryTag,
      makeInMemoryEntityRepository([kase(), film, charger] as Entity[]),
    ),
  };
  render(
    <EntifixQueryProvider>
      <MarketplaceAdminAdaptersProvider adapters={adapters}>
        <SuggestionsForm record={record} formId="s-form" submit={submit} />
        <button type="submit" form="s-form">
          Send
        </button>
      </MarketplaceAdminAdaptersProvider>
    </EntifixQueryProvider>,
  );
  return submit;
};

describe('SuggestionsForm', () => {
  it('is the form set-suggestions names', () => {
    expect(SUGGESTIONS_FORM).toBe('suggestions');
  });

  it('sends the rows that picked a product, in order', () => {
    expect(
      suggestionsOf([
        { key: 0, offeringId: 'film' },
        { key: 1, offeringId: '' },
        { key: 2, offeringId: 'charger' },
      ]),
    ).toEqual(['film', 'charger']);
  });

  it('adds a suggestion, never offering the product itself, with the revision it read', async () => {
    const submit = renderForm(kase({ revision: 3 }));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Agregar una sugerencia' }),
    );
    expect(screen.queryByRole('option', { name: 'Funda' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText(LABEL), 'film');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ offeringIds: ['film'], revision: 3 });
  });

  it('starts from the suggestions held, changes one row, and a removed row drops it', async () => {
    const submit = renderForm(
      kase({ suggestedOfferingIds: ['film', 'charger'] }),
    );

    const selects = await screen.findAllByLabelText(LABEL);
    expect(selects.map(one => (one as HTMLSelectElement).value)).toEqual([
      'film',
      'charger',
    ]);
    const second = selects[1] as HTMLSelectElement;
    await userEvent.selectOptions(second, '');
    await userEvent.selectOptions(second, 'film');
    await userEvent.click(
      screen.getByRole('button', { name: 'Quitar sugerencia 1' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ offeringIds: ['film'] });
  });

  it('names a held suggestion no longer in the catalog rather than emptying its row', async () => {
    renderForm(kase({ suggestedOfferingIds: ['gone'] }));

    expect(await screen.findByLabelText(LABEL)).toHaveValue('gone');
    expect(
      screen.getByRole('option', { name: 'gone (ya no está en tu catálogo)' }),
    ).toBeInTheDocument();
  });

  it('sends nothing while the offerings are still loading', async () => {
    const submit = renderForm(kase());

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByText('Cargando tus ofertas…')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    await screen.findByRole('button', { name: 'Agregar una sugerencia' });
  });

  it('stops offering another row at the most an offering suggests', async () => {
    renderForm(kase({ suggestedOfferingIds: ['film', 'charger', 'a', 'b'] }));

    await screen.findAllByLabelText(LABEL);
    expect(
      screen.queryByRole('button', { name: 'Agregar una sugerencia' }),
    ).toBeNull();
  });
});
