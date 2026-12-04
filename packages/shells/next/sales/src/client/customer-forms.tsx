'use client';

import { type EntityRepositoryTag, loadUCFactory } from '@entifix/business';
import {
  currencyDigits,
  type FilterGroup,
  formatScaled,
  formattingLocale,
} from '@entifix/core';
import type { EntityVerbFormProps } from '@entifix/next-shell';
import {
  Button,
  ButtonLink,
  Cluster,
  Money,
  MoneyInput,
  Select,
  Stack,
  Text,
  TextInput,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { useDataLoading } from '@entifix/react-integration';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import {
  type Customer,
  customerPriceSheetCsv,
  MAX_CUSTOMER_PRICES,
} from '@r10c/business-ts-sales-management';
import { useEffect, useState } from 'react';

import type { CustomerStatement } from './client-types';
import { useSalesAdapters, useSalesVendor } from './sales-context';
import { sheetLocale } from './sheet-locale';

/** The names the customer's verbs declare their forms under. */
export const CUSTOMER_PRICES_FORM = 'customer-prices';
export const CREDIT_LIMIT_FORM = 'credit-limit';
export const ACCOUNT_PAYMENT_FORM = 'account-payment';
export const STATEMENT_MAIL_FORM = 'statement-mail';
export const BUYER_INVITE_FORM = 'buyer-invite';
export const CREDIT_REFUND_FORM = 'credit-refund';
export const INTEREST_WAIVER_FORM = 'interest-waiver';

/** The most of the vendor's products a price list offers to pick from. */
export const PRICE_LIST_CHOICES = 200;

/** The vendor's own published products, which a price list may name. */
export const vendorFiltering = (
  vendorId: string | undefined,
): FilterGroup<PublishedOffering> | undefined =>
  vendorId === undefined
    ? undefined
    : {
        operator: 'and',
        values: [{ property: 'vendorId', operator: 'eq', value: vendorId }],
      };

/** The vendor's published products, for a picker and for their currency. */
const useVendorOfferings = (pageSize: number) => {
  const adapters = useSalesAdapters();
  const vendorId = useSalesVendor();
  return useDataLoading<PublishedOffering, EntityRepositoryTag>({
    uc: loadUCFactory<PublishedOffering>(),
    ctx: adapters.publishedOfferingRest,
    initialPageSize: pageSize,
    baseFiltering: vendorFiltering(vendorId),
    queryKey: ['published-offering', 'customer', vendorId, pageSize],
  });
};

/** The vendor's published products a list names, by their ids. */
export const listedFiltering = (
  vendorId: string | undefined,
  offeringIds: readonly string[],
): FilterGroup<PublishedOffering> => ({
  operator: 'and',
  values: [
    ...(vendorFiltering(vendorId)?.values ?? []),
    { property: 'offeringId', operator: 'in', values: [...offeringIds] },
  ],
});

/**
 * The published offerings a customer's list names — by the list's own ids,
 * never a page of the vendor's catalog, so a list naming a product past the
 * picker's page still downloads whole. One page holds any list: a list is
 * at most `MAX_CUSTOMER_PRICES` long, the most a page answers.
 */
const useListedOfferings = (offeringIds: readonly string[]) => {
  const adapters = useSalesAdapters();
  const vendorId = useSalesVendor();
  return useDataLoading<PublishedOffering, EntityRepositoryTag>({
    uc: loadUCFactory<PublishedOffering>(),
    ctx: adapters.publishedOfferingRest,
    initialPageSize: MAX_CUSTOMER_PRICES,
    baseFiltering: listedFiltering(vendorId, offeringIds),
    queryKey: ['published-offering', 'customer-prices', vendorId, offeringIds],
  });
};

/** One price being edited: a stable key, the product and the amount as typed. */
interface PriceDraft {
  readonly key: number;
  readonly offeringId: string;
  /** Minor units as a draft string, `''` while empty: `MoneyInput`'s shape. */
  readonly amount: string;
}

/**
 * What `set-prices` asks for (ADR 0088 §2): the customer's own price for each
 * product named, in the product's currency, for its own `pricePer`. A
 * customer pays the lower of this and what the quantity reaches, so a row can
 * only ever help them. The service checks every row against what the vendor
 * publishes; a refusal is shown by the dialog that holds the form.
 */
export function CustomerPricesForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Customer>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const offerings = useVendorOfferings(PRICE_LIST_CHOICES);
  const [rows, setRows] = useState<PriceDraft[]>(() =>
    (record.prices ?? []).map((price, index) => ({
      key: index,
      offeringId: price.offeringId,
      amount: String(price.amount),
    })),
  );
  const [next, setNext] = useState(rows.length);
  const offeringOf = (offeringId: string) =>
    offerings.items.find(offering => offering.offeringId === offeringId);
  const update = (key: number, change: Partial<PriceDraft>) =>
    setRows(current =>
      current.map(row => (row.key === key ? { ...row, ...change } : row)),
    );

  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          prices: rows.map(row => ({
            offeringId: row.offeringId,
            amount: Number(row.amount === '' ? Number.NaN : row.amount),
          })),
          ...(record.revision === undefined
            ? {}
            : { revision: record.revision }),
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('sales.customer.prices.hint')}</Text>
        <CustomerPriceDownload record={record} />
        {rows.length === 0 ? (
          <Text data-testid="customer-prices-empty">
            {t('sales.customer.prices.none')}
          </Text>
        ) : null}
        <ol className="m-0 flex list-none flex-col gap-xs p-0">
          {rows.map((row, index) => {
            const position = String(index + 1);
            const offeringId = `${formId}-offering-${String(row.key)}`;
            const amountId = `${formId}-amount-${String(row.key)}`;
            const offering = offeringOf(row.offeringId);
            return (
              <li key={row.key} data-testid="customer-price-row">
                <fieldset className="m-0 min-w-0 border-0 p-0">
                  <legend className="text-step--1 font-semibold">
                    {t('sales.customer.prices.row', { position })}
                  </legend>
                  <Cluster gap="xs" align="end">
                    <Stack gap="3xs" className="min-w-0">
                      <label
                        htmlFor={offeringId}
                        className="text-step--1 font-semibold"
                      >
                        {translateKey(
                          'entity:customer-price.fields.offeringId',
                        )}
                      </label>
                      <Select
                        id={offeringId}
                        value={row.offeringId}
                        onChange={event =>
                          update(row.key, { offeringId: event.target.value })
                        }
                      >
                        <option value="">
                          {t('sales.customer.prices.pick')}
                        </option>
                        {offerings.items.map(choice => (
                          <option
                            key={choice.offeringId}
                            value={choice.offeringId}
                          >
                            {choice.name}
                          </option>
                        ))}
                      </Select>
                    </Stack>
                    {/* A price means nothing until its product says what
                        currency it is sold in. */}
                    {offering === undefined ? null : (
                      <Stack gap="3xs" className="min-w-0">
                        <label
                          htmlFor={amountId}
                          className="text-step--1 font-semibold"
                        >
                          {translateKey('entity:customer-price.fields.amount')}
                        </label>
                        <MoneyInput
                          id={amountId}
                          value={row.amount}
                          onChange={amount => update(row.key, { amount })}
                          currency={offering.currency}
                          unit="minor"
                          locale={formattingLocale(locale)}
                          className="w-32"
                        />
                      </Stack>
                    )}
                    {offering === undefined ? null : (
                      <Text muted data-testid="customer-price-list">
                        {t('sales.customer.prices.listPrice')}{' '}
                        <Money
                          amount={offering.amount}
                          currency={offering.currency}
                          unit="minor"
                          locale={locale}
                        />
                      </Text>
                    )}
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
                      {t('sales.customer.prices.remove', { position })}
                    </Button>
                  </Cluster>
                </fieldset>
              </li>
            );
          })}
        </ol>
        {rows.length < MAX_CUSTOMER_PRICES ? (
          <Cluster>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setRows(current => [
                  ...current,
                  { key: next, offeringId: '', amount: '' },
                ]);
                setNext(next + 1);
              }}
            >
              {t('sales.customer.prices.add')}
            </Button>
          </Cluster>
        ) : null}
      </Stack>
    </form>
  );
}

/**
 * A customer's list as the price sheet loads it (ADR 0088 §10): their NIT or
 * CUI, each product's SKU and the amount as this locale writes it, so the
 * file edits in a spreadsheet and loads back unchanged. The products are read
 * by the list's own ids. A product published
 * without a SKU cannot be named in a sheet, so it is left out; a customer
 * without a tax id cannot be either, so there is nothing to download.
 */
export function CustomerPriceDownload({
  record,
}: {
  readonly record: Customer;
}) {
  const t = useT('r10c');
  const offerings = useListedOfferings(
    (record.prices ?? []).map(({ offeringId }) => offeringId),
  ).items;
  const locale = useLocale();
  const written = sheetLocale(locale);
  const taxId = record.taxId ?? '';
  const lines = (taxId === '' ? [] : (record.prices ?? [])).flatMap(
    ({ offeringId, amount }) => {
      const offering = offerings.find(one => one.offeringId === offeringId);
      const digits =
        offering === undefined ? undefined : currencyDigits(offering.currency);
      return offering?.sku === undefined || digits === undefined
        ? []
        : [
            {
              taxId,
              sku: offering.sku,
              price: formatScaled(amount, digits, written, {
                grouping: false,
              }),
            },
          ];
    },
  );
  if (lines.length === 0) return null;
  return (
    <Cluster gap="xs">
      <ButtonLink
        variant="secondary"
        size="sm"
        data-testid="customer-prices-download"
        href={`data:text/csv;charset=utf-8,${encodeURIComponent(
          customerPriceSheetCsv(written, lines),
        )}`}
        download={`prices-${taxId}.csv`}
      >
        {t('sales.customer.prices.download')}
      </ButtonLink>
    </Cluster>
  );
}

/**
 * The currency a customer's account is kept in: its own once opened, else
 * the one the vendor sells in — an account never mixes the two (ADR 0088 §3).
 */
const useAccountCurrency = (customerId: string) => {
  const { statementOf } = useSalesAdapters();
  const offerings = useVendorOfferings(1);
  const [statement, setStatement] = useState<CustomerStatement | undefined>();
  useEffect(() => {
    let live = true;
    void statementOf(customerId).then(read => {
      if (live) setStatement(read);
    });
    return () => {
      live = false;
    };
  }, [customerId, statementOf]);
  const opened = statement?.currency;
  return {
    statement,
    currency:
      opened !== undefined && opened !== ''
        ? opened
        : (offerings.items[0]?.currency ?? ''),
  };
};

/**
 * What `set-credit-limit` asks for: the most the customer may owe. A limit
 * below what they owe already stops new sales on account and moves nothing.
 */
export function CreditLimitForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Customer>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { statement, currency } = useAccountCurrency(String(record.id));
  const [limit, setLimit] = useState<string | undefined>(undefined);
  const value = limit ?? String(statement?.creditLimit ?? '');
  const id = `${formId}-limit`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          creditLimit: Number(value === '' ? Number.NaN : value),
          currency,
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('sales.customer.creditLimit.hint')}</Text>
        {currency === '' ? (
          <Text muted data-testid="account-no-currency">
            {t('sales.customer.noCurrency')}
          </Text>
        ) : (
          <>
            <label htmlFor={id} className="text-step--1 font-semibold">
              {translateKey('entity:customer-account.fields.creditLimit')}
            </label>
            <MoneyInput
              id={id}
              value={value}
              onChange={setLimit}
              currency={currency}
              unit="minor"
              locale={formattingLocale(locale)}
              className="w-40"
            />
          </>
        )}
      </Stack>
    </form>
  );
}

/**
 * What `record-payment` asks for: how much the customer paid on account, and
 * what the cashier wrote on the receipt. At most what they owe.
 */
export function AccountPaymentForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<Customer>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { statement, currency } = useAccountCurrency(String(record.id));
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const amountId = `${formId}-amount`;
  const referenceId = `${formId}-reference`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          amount: Number(amount === '' ? Number.NaN : amount),
          currency,
          ...(reference.trim() === '' ? {} : { reference: reference.trim() }),
        });
      }}
    >
      <Stack gap="s">
        {statement === undefined || currency === '' ? null : (
          <Text data-testid="account-payment-owed">
            {t('sales.customer.payment.owed')}{' '}
            <Money
              amount={statement.balance}
              currency={currency}
              unit="minor"
              locale={locale}
            />
          </Text>
        )}
        {currency === '' ? (
          <Text muted data-testid="account-no-currency">
            {t('sales.customer.noCurrency')}
          </Text>
        ) : (
          <>
            <label htmlFor={amountId} className="text-step--1 font-semibold">
              {translateKey('entity:account-movement.fields.amount')}
            </label>
            <MoneyInput
              id={amountId}
              value={amount}
              onChange={setAmount}
              currency={currency}
              unit="minor"
              locale={formattingLocale(locale)}
              className="w-40"
            />
          </>
        )}
        <label htmlFor={referenceId} className="text-step--1 font-semibold">
          {translateKey('entity:account-movement.fields.reference')}
        </label>
        <TextInput
          id={referenceId}
          value={reference}
          autoComplete="off"
          onChange={event => setReference(event.target.value)}
        />
      </Stack>
    </form>
  );
}

/**
 * An amount of the account's money and what the cashier wrote: the shape
 * `refund-credit` and `waive-interest` share. `limit` is what the service
 * allows at most, shown beside the input; the service refuses the rest.
 */
function AccountAmountForm({
  record,
  formId,
  submit,
  limitOf,
  limitLabel,
  limitTestId,
}: EntityVerbFormProps<Customer> & {
  readonly limitOf: (statement: CustomerStatement) => number;
  readonly limitLabel: string;
  readonly limitTestId: string;
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { statement, currency } = useAccountCurrency(String(record.id));
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const amountId = `${formId}-amount`;
  const referenceId = `${formId}-reference`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          amount: Number(amount === '' ? Number.NaN : amount),
          currency,
          ...(reference.trim() === '' ? {} : { reference: reference.trim() }),
        });
      }}
    >
      <Stack gap="s">
        {statement === undefined || currency === '' ? null : (
          <Text data-testid={limitTestId}>
            {limitLabel}{' '}
            <Money
              amount={limitOf(statement)}
              currency={currency}
              unit="minor"
              locale={locale}
            />
          </Text>
        )}
        {currency === '' ? (
          <Text muted data-testid="account-no-currency">
            {t('sales.customer.noCurrency')}
          </Text>
        ) : (
          <>
            <label htmlFor={amountId} className="text-step--1 font-semibold">
              {translateKey('entity:account-movement.fields.amount')}
            </label>
            <MoneyInput
              id={amountId}
              value={amount}
              onChange={setAmount}
              currency={currency}
              unit="minor"
              locale={formattingLocale(locale)}
              className="w-40"
            />
          </>
        )}
        <label htmlFor={referenceId} className="text-step--1 font-semibold">
          {translateKey('entity:account-movement.fields.reference')}
        </label>
        <TextInput
          id={referenceId}
          value={reference}
          autoComplete="off"
          onChange={event => setReference(event.target.value)}
        />
      </Stack>
    </form>
  );
}

/**
 * What `refund-credit` asks for (ADR 0089 §6): how much of the customer's held
 * credit the cashier hands back in cash, and what they wrote on the slip. At
 * most what is held; the service refuses the rest.
 */
export function CreditRefundForm(props: EntityVerbFormProps<Customer>) {
  const t = useT('r10c');
  return (
    <AccountAmountForm
      {...props}
      limitOf={statement => Math.max(0, -statement.balance)}
      limitLabel={t('sales.customer.statement.credit')}
      limitTestId="credit-refund-held"
    />
  );
}

/**
 * What `waive-interest` asks for (ADR 0091 §4): how much of the interest
 * still charged the owner forgives, and why. At most what is open.
 */
export function InterestWaiverForm(props: EntityVerbFormProps<Customer>) {
  const translateKey = useTranslateKey();
  return (
    <AccountAmountForm
      {...props}
      limitOf={statement => statement.interestOpen}
      limitLabel={translateKey('entity:customer-account.fields.interestOpen')}
      limitTestId="interest-waiver-open"
    />
  );
}

/** The language a statement is written in: the vendor's own, Spanish by default. */
export const statementLanguageOf = (locale: string): 'es' | 'en' =>
  locale === 'en' ? 'en' : 'es';

/**
 * A verb that mails the customer at the address on file — never one typed
 * here — in the vendor's own language. A customer with no email is told so
 * before anything is sent; the service refuses the same thing.
 */
const mailToForm = (copy: 'statementMail' | 'buyerInvite', testId: string) =>
  function MailToForm({
    record,
    formId,
    submit,
  }: EntityVerbFormProps<Customer>) {
    const t = useT('r10c');
    const locale = useLocale();
    const email = record.email?.trim() ?? '';
    return (
      <form
        id={formId}
        onSubmit={event => {
          event.preventDefault();
          submit({ language: statementLanguageOf(locale) });
        }}
      >
        {email === '' ? (
          <Text data-testid={`${testId}-no-email`}>
            {t(`sales.customer.${copy}.noEmail`)}
          </Text>
        ) : (
          <Text data-testid={`${testId}-to`}>
            {t(`sales.customer.${copy}.to`, { email })}
          </Text>
        )}
      </form>
    );
  };

/** What `send-statement` confirms (ADR 0088 §9): where the statement goes. */
export const StatementMailForm = mailToForm('statementMail', 'statement-mail');

/**
 * What `invite-buyer` confirms (ADR 0093 §3): where the one-time link to buy
 * on account at the storefront goes.
 */
export const BuyerInviteForm = mailToForm('buyerInvite', 'buyer-invite');
