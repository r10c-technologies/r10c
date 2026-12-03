'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud, useLocaleHref } from '@entifix/next-shell';
import {
  ButtonLink,
  EntityTableToolbar,
  useTranslateKey,
} from '@entifix/react-controls';
import {
  Customer,
  CustomerImport,
  SalesChannel,
} from '@r10c/business-ts-sales-management';

import {
  CUSTOMER_IMPORT_LIST_SURFACE,
  CUSTOMER_IMPORT_SURFACE,
  CUSTOMER_SURFACE,
  SALES_CHANNEL_SURFACE,
} from '../sales-surfaces';
import {
  ACCOUNT_PAYMENT_FORM,
  AccountPaymentForm,
  BUYER_INVITE_FORM,
  BuyerInviteForm,
  CREDIT_LIMIT_FORM,
  CREDIT_REFUND_FORM,
  CreditLimitForm,
  CreditRefundForm,
  CUSTOMER_PRICES_FORM,
  CustomerPricesForm,
  INTEREST_WAIVER_FORM,
  InterestWaiverForm,
  STATEMENT_MAIL_FORM,
  StatementMailForm,
} from './customer-forms';
import { CustomerStatementRegion } from './customer-statement-region';
import { useSalesAdapters } from './sales-context';

/**
 * The channel screens, declared rather than written.
 *
 * `$metadata` is app-relative, so it travels through the host's own proxy and
 * carries the session cookie — the descriptor is filtered by the verified
 * principal, so a `user` sees the list without a Save and an `admin` sees both
 * (ADR 0026).
 */

/**
 * A vendor's selling channels.
 *
 * `status` is left editable on purpose, and it is the member that matters: a
 * channel is retired by moving it to `inactive` rather than by deleting it,
 * because every order placed through one keeps a copy of its name and type and
 * the vendor's own reporting still joins on the id. The Delete the descriptor
 * offers is for the channel nobody has sold through yet.
 */
export const salesChannelCrud: EntityCrud<SalesChannel> = makeEntityCrud(
  SalesChannel,
  {
    useAdapters: useSalesAdapters,
    basePath: SALES_CHANNEL_SURFACE.basePath,
    catalogKey: SALES_CHANNEL_SURFACE.entityKey,
    repository: 'salesChannelRest',
    write: 'salesChannelWriter',
    // Server-assigned by the Mongo adapter on create, so asking a vendor to
    // type one would be asking for a value the service overwrites.
    hiddenFields: ['id'],
    metadata: 'metadata',
  },
);

/**
 * The way into the customer import, on the customers' list and the imports'
 * own: a plain link to the flow's route, so it opens in a new tab like any
 * other link (ADR 0088 §8).
 */
export function CustomerImportLink() {
  const translateKey = useTranslateKey();
  const withLocale = useLocaleHref();
  return (
    <ButtonLink
      variant="secondary"
      size="sm"
      href={withLocale(CUSTOMER_IMPORT_SURFACE.basePath)}
    >
      {translateKey(CUSTOMER_IMPORT_SURFACE.navLabelKey)}
    </ButtonLink>
  );
}

/**
 * ⚠️ `EntityTableToolbar` itself, never a component that renders one:
 * `EntityTable` sorts its slots by component identity, so a wrapper is not a
 * toolbar and renders nothing.
 */
const customerImportToolbar = (
  <EntityTableToolbar>
    <CustomerImportLink />
  </EntityTableToolbar>
);

/** The statement, on the customer's record page. */
export const customerRegions = (customer: Customer) => [
  <CustomerStatementRegion key="statement" customer={customer} />,
];

/**
 * A vendor's own customers (ADR 0088): who they are on the fiscal document,
 * the prices they were promised, and what they owe.
 *
 * A customer is never deleted — every order and account line names them — so
 * the service serves no `DELETE` and the descriptor offers none; one the
 * vendor stops dealing with is saved `retired`. The price list, the credit
 * limit and a payment on account are verbs with forms of their own, and the
 * statement is a region on the record page.
 */
export const customerCrud: EntityCrud<Customer> = makeEntityCrud(Customer, {
  useAdapters: useSalesAdapters,
  basePath: CUSTOMER_SURFACE.basePath,
  catalogKey: CUSTOMER_SURFACE.entityKey,
  repository: 'customerRest',
  write: 'customerWriter',
  // The price list is `set-prices`' form; the save carries the stored rows.
  hiddenFields: ['id', 'prices'],
  metadata: 'metadata',
  useCases: 'customerUseCases',
  verbForms: {
    [CUSTOMER_PRICES_FORM]: CustomerPricesForm,
    [CREDIT_LIMIT_FORM]: CreditLimitForm,
    [ACCOUNT_PAYMENT_FORM]: AccountPaymentForm,
    [STATEMENT_MAIL_FORM]: StatementMailForm,
    [BUYER_INVITE_FORM]: BuyerInviteForm,
    [CREDIT_REFUND_FORM]: CreditRefundForm,
    [INTEREST_WAIVER_FORM]: InterestWaiverForm,
  },
  regions: customerRegions,
  toolbar: customerImportToolbar,
});

/**
 * What each customer import did (ADR 0088 §8): read-only — the import verb
 * writes every record, and its rejected rows are the vendor's to-do list.
 */
export const customerImportCrud: EntityCrud<CustomerImport> = makeEntityCrud(
  CustomerImport,
  {
    useAdapters: useSalesAdapters,
    basePath: CUSTOMER_IMPORT_LIST_SURFACE.basePath,
    catalogKey: CUSTOMER_IMPORT_LIST_SURFACE.entityKey,
    repository: 'customerImportRest',
    metadata: 'metadata',
    hiddenFields: ['id'],
    initialSorting: { 0: { property: 'importedAt', type: 'desc' } },
    toolbar: customerImportToolbar,
  },
);

/**
 * Every generated sales screen, for the host's workspace registry to derive its
 * `master:` tabs from — the same list the nav and the search sources come from,
 * so a second sales entity is one `SalesSurface` and one `makeEntityCrud` call.
 */
export const SALES_CRUDS = [
  salesChannelCrud,
  customerCrud,
  customerImportCrud,
] as const;

export const SalesChannelListClientPage = salesChannelCrud.ListPage;
export const SalesChannelSingleViewClientPage = salesChannelCrud.SingleViewPage;
export const CustomerListClientPage = customerCrud.ListPage;
export const CustomerSingleViewClientPage = customerCrud.SingleViewPage;
export const CustomerImportListClientPage = customerImportCrud.ListPage;
export const CustomerImportSingleViewClientPage =
  customerImportCrud.SingleViewPage;
