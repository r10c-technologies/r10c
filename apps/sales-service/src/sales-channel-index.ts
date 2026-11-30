import { envelopeEntityName } from '@entifix/core';
import {
  Customer,
  CustomerAccount,
  SalesChannel,
} from '@r10c/business-ts-sales-management';

/** The channel collection, matching `@entity({ key })`. */
export const SALES_CHANNEL_COLLECTION = envelopeEntityName(SalesChannel);

/** A vendor's customers, and what each owes (ADR 0088). */
export const CUSTOMER_COLLECTION = envelopeEntityName(Customer);
export const CUSTOMER_ACCOUNT_COLLECTION = envelopeEntityName(CustomerAccount);
