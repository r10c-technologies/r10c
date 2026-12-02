import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Customer } from '@r10c/business-ts-sales-management';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { CustomerStatement } from './client-types.js';
import { CustomerStatementPrint } from './customer-statement-print.js';
import { SalesProvider } from './sales-context.js';

const STATEMENT: CustomerStatement = {
  balance: 7_000,
  creditLimit: 10_000,
  available: 3_000,
  currency: 'GTQ',
  aging: { current: 2_000, days31to60: 0, days61to90: 0, over90: 5_000 },
  overdue: 0,
  termDays: 30,
  interestOpen: 0,
  movements: [
    {
      id: 'm-1',
      kind: 'opening',
      amount: 7_000,
      currency: 'GTQ',
      recordedAt: '2026-08-01T12:00:00.000Z',
    },
  ],
};

const customers = [
  Object.assign(new Customer('Constructora Sol'), {
    id: 'k-1',
    taxIdType: 'nit',
    taxId: '576937K',
  }),
  Object.assign(new Customer('Taller Luna'), { id: 'k-2' }),
];

const renderPrint = (
  customerId: string,
  statementOf: (id: string) => Promise<CustomerStatement | undefined> = () =>
    Promise.resolve(STATEMENT),
) =>
  render(
    <SalesProvider
      adapters={{
        ...createClientAdapters(),
        customerRest: Context.make(
          EntityRepositoryTag,
          makeInMemoryEntityRepository(customers as Entity[]),
        ),
        statementOf,
      }}
    >
      <CustomerStatementPrint customerId={customerId} />
    </SalesProvider>,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the statement on paper', () => {
  it('names the customer and their NIT, dates it, and prints it', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderPrint('k-1');

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Estado de cuenta',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Constructora Sol')).toBeInTheDocument();
    expect(screen.getByText(/576937K/)).toBeInTheDocument();
    expect(screen.getByTestId('statement-print-as-of')).toHaveTextContent(
      /^Al /,
    );
    expect(screen.getByTestId('customer-statement-line')).toHaveTextContent(
      'Saldo inicial',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir' }));

    expect(print).toHaveBeenCalledOnce();
  });

  it('leaves out a tax id a consumidor final does not have', async () => {
    renderPrint('k-2');

    expect(await screen.findByText('Taller Luna')).toBeInTheDocument();
    expect(screen.queryByText(/NIT/)).toBeNull();
  });

  it('says it could not be read, for an unknown customer or an unreadable statement', async () => {
    const { unmount } = renderPrint('k-9');
    expect(
      await screen.findByTestId('statement-print-failed'),
    ).toBeInTheDocument();
    unmount();

    renderPrint('k-1', () => Promise.resolve(undefined));
    expect(
      await screen.findByTestId('statement-print-failed'),
    ).toBeInTheDocument();
  });

  it('drops what answers after the page closed', async () => {
    let answer: (statement: CustomerStatement) => void = () => undefined;
    const late = new Promise<CustomerStatement>(resolve => {
      answer = resolve;
    });
    const { unmount } = renderPrint('k-1', () => late);
    expect(
      screen.getByText('Cargando el estado de cuenta…'),
    ).toBeInTheDocument();
    unmount();
    answer(STATEMENT);
    await late;

    expect(screen.queryByTestId('statement-print')).toBeNull();
  });
});
