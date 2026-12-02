import { Customer } from '@r10c/business-ts-sales-management';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { CustomerStatement } from './client-types.js';
import { SalesProvider } from './sales-context.js';
import { customerRegions } from './sales-crud.js';

const sol = Object.assign(new Customer('Ferretería Sol'), { id: 'k-1' });

const STATEMENT: CustomerStatement = {
  balance: 7_000,
  creditLimit: 10_000,
  available: 3_000,
  currency: 'GTQ',
  aging: { current: 2_000, days31to60: 0, days61to90: 0, over90: 5_000 },
  overdue: 5000,
  termDays: 30,
  interestOpen: 120,
  movements: [
    {
      id: 'm-1',
      kind: 'charge',
      amount: 9_000,
      currency: 'GTQ',
      orderNumber: 'R-1',
      recordedAt: '2026-08-01T12:00:00.000Z',
    },
    {
      id: 'm-2',
      kind: 'payment',
      amount: -2_000,
      currency: 'GTQ',
      reference: 'REC-1',
      recordedAt: '2026-11-20T12:00:00.000Z',
    },
  ],
};

const renderRegion = (
  statementOf: (id: string) => Promise<CustomerStatement | undefined>,
) =>
  render(
    <SalesProvider adapters={{ ...createClientAdapters(), statementOf }}>
      {customerRegions(sol)}
    </SalesProvider>,
  );

vi.mock('next/navigation', () => ({
  usePathname: () => '/es/sales/customer/k-1',
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('the customer statement region', () => {
  it('opens the statement laid out for paper in a tab of its own', async () => {
    renderRegion(() => Promise.resolve(STATEMENT));

    const link = await screen.findByRole('link', {
      name: 'Imprimir o guardar PDF',
    });
    expect(link).toHaveAttribute(
      'href',
      expect.stringMatching(/\/sales\/customer\/k-1\/statement$/),
    );
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('shows what is owed, what is left, how old it is, and every line', async () => {
    renderRegion(() => Promise.resolve(STATEMENT));

    expect(
      await screen.findByTestId('customer-statement-balance'),
    ).toHaveTextContent(/70[.,]00/);
    expect(
      screen.getByTestId('customer-statement-available'),
    ).toHaveTextContent(/30[.,]00/);
    expect(screen.getByTestId('customer-aging-over90')).toHaveTextContent(
      /50[.,]00/,
    );
    expect(screen.getByTestId('customer-statement-overdue')).toHaveTextContent(
      /50[.,]00/,
    );
    expect(screen.getByTestId('customer-statement-interest')).toHaveTextContent(
      /1[.,]20/,
    );
    const lines = screen.getAllByTestId('customer-statement-line');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent('R-1');
    expect(lines[1]).toHaveTextContent('REC-1');
  });

  it('shows a balance below zero as the credit the customer holds', async () => {
    renderRegion(() => Promise.resolve({ ...STATEMENT, balance: -1_500 }));

    expect(
      await screen.findByTestId('customer-statement-credit'),
    ).toHaveTextContent('15.00');
    expect(screen.queryByTestId('customer-statement-balance')).toBeNull();
  });

  it('says an account was never opened, and that nothing moved yet', async () => {
    renderRegion(() =>
      Promise.resolve({ ...STATEMENT, currency: '', movements: [] }),
    );

    expect(
      await screen.findByTestId('customer-statement-closed'),
    ).toBeInTheDocument();
  });

  it('lists no line for an opened account nothing moved yet', async () => {
    renderRegion(() => Promise.resolve({ ...STATEMENT, movements: [] }));

    expect(
      await screen.findByText('Sin movimientos todavía.'),
    ).toBeInTheDocument();
  });

  it('says a failed read failed, and reads again on retry', async () => {
    const statementOf = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(STATEMENT);
    renderRegion(statementOf);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reintentar' }),
    );

    expect(
      await screen.findByTestId('customer-statement-balance'),
    ).toBeInTheDocument();
    expect(statementOf).toHaveBeenCalledTimes(2);
  });

  it('drops a statement that answers after the page closed', async () => {
    let answer: (statement: CustomerStatement) => void = () => undefined;
    const late = new Promise<CustomerStatement>(resolve => {
      answer = resolve;
    });
    const { unmount } = renderRegion(() => late);
    unmount();
    answer(STATEMENT);
    await late;

    expect(screen.queryByTestId('customer-statement-balance')).toBeNull();
  });
});
