'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud } from '@entifix/next-shell';
import { Customer, SalesChannel } from '@r10c/business-ts-sales-management';

import { CUSTOMER_SURFACE, SALES_CHANNEL_SURFACE } from '../sales-surfaces';
import {
  ACCOUNT_PAYMENT_FORM,
  AccountPaymentForm,
  CREDIT_LIMIT_FORM,
  CreditLimitForm,
  CUSTOMER_PRICES_FORM,
  CustomerPricesForm,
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
  },
  regions: customerRegions,
});

/**
 * Every generated sales screen, for the host's workspace registry to derive its
 * `master:` tabs from — the same list the nav and the search sources come from,
 * so a second sales entity is one `SalesSurface` and one `makeEntityCrud` call.
 */
export const SALES_CRUDS = [salesChannelCrud, customerCrud] as const;

export const SalesChannelListClientPage = salesChannelCrud.ListPage;
export const SalesChannelSingleViewClientPage = salesChannelCrud.SingleViewPage;
export const CustomerListClientPage = customerCrud.ListPage;
export const CustomerSingleViewClientPage = customerCrud.SingleViewPage;
