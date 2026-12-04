import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import { Customer } from '@r10c/business-ts-sales-management';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context } from 'effect';
import type { ComponentType } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { CustomerStatement, SalesAdapters } from './client-types.js';
import {
  ACCOUNT_PAYMENT_FORM,
  AccountPaymentForm,
  BuyerInviteForm,
  CREDIT_LIMIT_FORM,
  CREDIT_REFUND_FORM,
  CreditLimitForm,
  CreditRefundForm,
  CUSTOMER_PRICES_FORM,
  CustomerPricesForm,
  InterestWaiverForm,
  listedFiltering,
  STATEMENT_MAIL_FORM,
  statementLanguageOf,
  StatementMailForm,
  vendorFiltering,
} from './customer-forms.js';
import { SalesProvider } from './sales-context.js';

const nail = () =>
  Object.assign(new PublishedOffering(), {
    id: 'published-nail',
    offeringId: 'nail',
    vendorId: 'org-1',
    name: 'Clavo',
    amount: 500,
    currency: 'GTQ',
  });

const STATEMENT: CustomerStatement = {
  balance: 4_000,
  creditLimit: 10_000,
  available: 6_000,
  currency: 'GTQ',
  aging: { current: 4_000, days31to60: 0, days61to90: 0, over90: 0 },
  overdue: 0,
  termDays: 30,
  interestOpen: 300,
  movements: [],
};

const adapters = (
  statement: CustomerStatement | null = STATEMENT,
  offerings: () => PublishedOffering[] = () => [nail()],
): SalesAdapters => ({
  ...createClientAdapters(),
  publishedOfferingRest: Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository(offerings() as Entity[]),
  ),
  statementOf: () => Promise.resolve(statement ?? undefined),
});

const customer = (prices?: Customer['prices'], revision?: number) =>
  Object.assign(new Customer('Ferretería Sol'), {
    id: 'k-1',
    ...(prices === undefined ? {} : { prices }),
    ...(revision === undefined ? {} : { revision }),
  });

const renderForm = (
  Form: ComponentType<{
    record: Customer;
    formId: string;
    submit: (payload: unknown) => void;
  }>,
  record: Customer,
  given: SalesAdapters = adapters(),
) => {
  const submit = vi.fn();
  render(
    <EntifixQueryProvider>
      <SalesProvider adapters={given} vendorId="org-1">
        <Form record={record} formId="verb-form" submit={submit} />
        <button type="submit" form="verb-form">
          Send
        </button>
      </SalesProvider>
    </EntifixQueryProvider>,
  );
  return submit;
};

describe('the customer verb forms', () => {
  it('takes no payment where there is no currency to keep it in', async () => {
    renderForm(
      AccountPaymentForm,
      customer(),
      adapters({ ...STATEMENT, currency: '' }, () => []),
    );

    expect(
      await screen.findByTestId('account-no-currency'),
    ).toBeInTheDocument();
  });

  it('are the forms the verbs name', () => {
    expect([
      CUSTOMER_PRICES_FORM,
      CREDIT_LIMIT_FORM,
      ACCOUNT_PAYMENT_FORM,
      STATEMENT_MAIL_FORM,
      CREDIT_REFUND_FORM,
    ]).toEqual([
      'customer-prices',
      'credit-limit',
      'account-payment',
      'statement-mail',
      'credit-refund',
    ]);
    expect(vendorFiltering(undefined)).toBeUndefined();
    expect(listedFiltering(undefined, ['o-1'])).toEqual({
      operator: 'and',
      values: [{ property: 'offeringId', operator: 'in', values: ['o-1'] }],
    });
  });

  it('adds a price for one of the vendor’s products, shows its list price, and sends the revision read', async () => {
    const submit = renderForm(CustomerPricesForm, customer(undefined, 3));

    expect(
      await screen.findByTestId('customer-prices-empty'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Agregar precio' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Clavo' })).toBeInTheDocument(),
    );
    await userEvent.selectOptions(screen.getByLabelText('Producto'), 'nail');
    expect(
      await screen.findByTestId('customer-price-list'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Precio'), '4');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      prices: [{ offeringId: 'nail', amount: 400 }],
      revision: 3,
    });
  });

  it('starts from the stored prices, removes one, and sends an empty amount as unreadable', async () => {
    const submit = renderForm(
      CustomerPricesForm,
      customer([
        { offeringId: 'nail', amount: 450 },
        { offeringId: 'gone', amount: 1 },
      ]),
    );

    await screen.findByTestId('customer-price-list');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Quitar precio 2' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Agregar precio' }),
    );
    // Picking the new row's product leaves the first row as it was.
    await userEvent.selectOptions(
      screen.getAllByLabelText('Producto')[1] as HTMLElement,
      'nail',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      prices: [
        { offeringId: 'nail', amount: 450 },
        { offeringId: 'nail', amount: Number.NaN },
      ],
    });
  });

  it('downloads the list as the price sheet it loads from, leaving out what a sheet cannot name', async () => {
    const offerings = () => [
      Object.assign(nail(), { sku: 'CLA-1' }),
      Object.assign(nail(), {
        id: 'published-yen',
        offeringId: 'yen',
        name: 'Yen',
        sku: 'YEN-1',
        currency: 'JPY',
      }),
      Object.assign(nail(), {
        id: 'published-odd',
        offeringId: 'odd',
        name: 'Raro',
        sku: 'ODD-1',
        currency: 'ZZZ',
      }),
      Object.assign(nail(), { id: 'published-bare', offeringId: 'bare' }),
    ];
    const record = Object.assign(
      customer([
        { offeringId: 'nail', amount: 1_250_050 },
        { offeringId: 'yen', amount: 300 },
        { offeringId: 'odd', amount: 1 },
        { offeringId: 'bare', amount: 1 },
        { offeringId: 'gone', amount: 1 },
      ]),
      { taxId: '576937K' },
    );
    renderForm(CustomerPricesForm, record, adapters(STATEMENT, offerings));

    const link = await screen.findByTestId('customer-prices-download');
    expect(link).toHaveTextContent('Descargar sus precios');
    expect(link).toHaveAttribute('download', 'prices-576937K.csv');
    const csv = decodeURIComponent(
      (link.getAttribute('href') ?? '').replace(
        'data:text/csv;charset=utf-8,',
        '',
      ),
    );
    // No grouping, so the amount reads back as the same number.
    expect(csv.trimEnd().split('\n')).toEqual([
      'NIT o CUI,SKU,Precio',
      '576937K,CLA-1,12500.5',
      '576937K,YEN-1,300',
    ]);
  });

  it('downloads a price for a product past the picker’s page', async () => {
    const catalog = () =>
      Array.from({ length: 250 }, (_, at) =>
        Object.assign(nail(), {
          id: `published-${String(at)}`,
          offeringId: `o-${String(at)}`,
          sku: `SKU-${String(at)}`,
        }),
      );
    renderForm(
      CustomerPricesForm,
      Object.assign(customer([{ offeringId: 'o-249', amount: 100 }]), {
        taxId: '576937K',
      }),
      adapters(STATEMENT, catalog),
    );

    const link = await screen.findByTestId('customer-prices-download');
    expect(decodeURIComponent(link.getAttribute('href') ?? '')).toContain(
      '576937K,SKU-249,1',
    );
  });

  it('offers no download for a customer a sheet cannot name, or with no prices', async () => {
    const withSku = () => [Object.assign(nail(), { sku: 'CLA-1' })];
    renderForm(
      CustomerPricesForm,
      customer([{ offeringId: 'nail', amount: 450 }]),
      adapters(STATEMENT, withSku),
    );
    await screen.findByTestId('customer-price-list');
    expect(screen.queryByTestId('customer-prices-download')).toBeNull();
    cleanup();

    renderForm(
      CustomerPricesForm,
      Object.assign(customer(), { taxId: '576937K' }),
      adapters(STATEMENT, withSku),
    );
    await screen.findByTestId('customer-prices-empty');
    expect(screen.queryByTestId('customer-prices-download')).toBeNull();
  });

  it('offers no further row once the list is as long as a list may be', async () => {
    renderForm(
      CustomerPricesForm,
      customer(
        Array.from({ length: 200 }, (_, index) => ({
          offeringId: `o-${String(index)}`,
          amount: 1,
        })),
      ),
    );

    expect(await screen.findAllByTestId('customer-price-row')).toHaveLength(
      200,
    );
    expect(screen.queryByRole('button', { name: 'Agregar precio' })).toBeNull();
  });

  it('drops a statement that answers after the form closed', async () => {
    let answer: (statement: CustomerStatement) => void = () => undefined;
    const late = new Promise<CustomerStatement>(resolve => {
      answer = resolve;
    });
    const { unmount } = render(
      <EntifixQueryProvider>
        <SalesProvider
          adapters={{ ...adapters(), statementOf: () => late }}
          vendorId="org-1"
        >
          <CreditLimitForm record={customer()} formId="f" submit={vi.fn()} />
        </SalesProvider>
      </EntifixQueryProvider>,
    );
    unmount();
    answer(STATEMENT);
    await late;

    expect(screen.queryByLabelText('Límite de crédito')).toBeNull();
  });

  it('sets a credit limit in the account’s own currency, from the one standing', async () => {
    const submit = renderForm(CreditLimitForm, customer());

    await waitFor(() =>
      expect(screen.getByLabelText('Límite de crédito')).toHaveValue('100.00'),
    );
    await userEvent.clear(screen.getByLabelText('Límite de crédito'));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      creditLimit: Number.NaN,
      currency: 'GTQ',
    });
  });

  it('opens a never-opened account in the currency the vendor sells in', async () => {
    const submit = renderForm(
      CreditLimitForm,
      customer(),
      adapters({ ...STATEMENT, currency: '', creditLimit: 0 }),
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Límite de crédito')).toHaveValue('0.00'),
    );
    await userEvent.clear(screen.getByLabelText('Límite de crédito'));
    await userEvent.type(screen.getByLabelText('Límite de crédito'), '50');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({
        creditLimit: 5_000,
        currency: 'GTQ',
      }),
    );
  });

  it('asks for a product first when there is no currency to keep an account in', async () => {
    const submit = renderForm(
      CreditLimitForm,
      customer(),
      adapters(null, () => []),
    );

    expect(
      await screen.findByTestId('account-no-currency'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      creditLimit: Number.NaN,
      currency: '',
    });
  });

  it('takes a payment on account, with what is owed beside it and a trimmed reference', async () => {
    const submit = renderForm(AccountPaymentForm, customer());

    expect(
      await screen.findByTestId('account-payment-owed'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Importe'), '15');
    await userEvent.type(screen.getByLabelText('Referencia'), ' REC-9 ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      amount: 1_500,
      currency: 'GTQ',
      reference: 'REC-9',
    });
  });

  it('sends no reference when none was written, and no amount as unreadable', async () => {
    const submit = renderForm(AccountPaymentForm, customer(), adapters(null));

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.queryByTestId('account-payment-owed')).toBeNull();
    expect(submit).toHaveBeenCalledWith({
      amount: Number.NaN,
      currency: 'GTQ',
    });
  });
});

describe('waiving interest', () => {
  it('shows the interest still open, and waives what the owner typed', async () => {
    const submit = renderForm(InterestWaiverForm, customer(), adapters());

    expect(await screen.findByTestId('interest-waiver-open')).toHaveTextContent(
      '3.00',
    );
    await userEvent.type(screen.getByLabelText('Importe'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ amount: 100, currency: 'GTQ' });
  });
});

describe('paying credit back', () => {
  it('shows the credit held, and pays back what the cashier typed', async () => {
    const submit = renderForm(
      CreditRefundForm,
      customer(),
      adapters({ ...STATEMENT, balance: -2_500, available: 12_500 }),
    );

    expect(await screen.findByTestId('credit-refund-held')).toHaveTextContent(
      '25.00',
    );
    await userEvent.type(screen.getByLabelText('Importe'), '20');
    await userEvent.type(screen.getByLabelText('Referencia'), ' CAJA-1 ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      amount: 2_000,
      currency: 'GTQ',
      reference: 'CAJA-1',
    });
  });

  it('asks for nothing it cannot keep, and sends what was not typed as unreadable', async () => {
    const submit = renderForm(
      CreditRefundForm,
      customer(),
      adapters({ ...STATEMENT, currency: '' }, () => []),
    );

    expect(
      await screen.findByTestId('account-no-currency'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenCalledWith({ amount: Number.NaN, currency: '' });
  });

  it('holds nothing to show before the statement answered', async () => {
    renderForm(CreditRefundForm, customer(), adapters(null));

    expect(await screen.findByLabelText('Importe')).toBeInTheDocument();
    expect(screen.queryByTestId('credit-refund-held')).toBeNull();
  });
});

describe('mailing a statement', () => {
  it('names the address on file and sends the vendor’s language', async () => {
    const submit = renderForm(
      StatementMailForm,
      Object.assign(customer(), { email: ' sol@example.com ' }),
    );

    expect(screen.getByTestId('statement-mail-to')).toHaveTextContent(
      'El estado de cuenta se enviará a sol@example.com.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ language: 'es' });
  });

  it('says there is nowhere to send it to a customer with no email', () => {
    renderForm(StatementMailForm, customer());

    expect(screen.getByTestId('statement-mail-no-email')).toBeInTheDocument();
  });

  it('confirms where a storefront invitation goes (ADR 0093 §3)', () => {
    renderForm(
      BuyerInviteForm,
      Object.assign(customer(), { email: 'sol@example.com' }),
    );
    expect(screen.getByTestId('buyer-invite-to')).toHaveTextContent(
      'sol@example.com',
    );
  });

  it('writes in English for a vendor reading in English, Spanish otherwise', () => {
    expect(['en', 'es', 'fr'].map(statementLanguageOf)).toEqual([
      'en',
      'es',
      'es',
    ]);
  });
});
