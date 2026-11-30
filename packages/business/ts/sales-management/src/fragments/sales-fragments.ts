import { defineFragment } from '@entifix/business/flow';
import { openStruct } from '@entifix/core';
import { participantRefusal } from '@r10c/business-ts-flow-contracts';
import { Schema } from 'effect';

/** The participant every sales fragment calls. */
const PARTICIPANT = 'sales-service';

/** The charge's movement id: provided by the charge, named on the payment. */
const PaymentReference = Schema.String;

/**
 * Charge a counter sale to the customer's account (ADR 0088 §4). Before the
 * commit point — `flow.commit` for a sale on account — so a refusal undoes
 * the sale: `creditLimitExceeded` when it would pass the limit. Compensated by
 * reversing the charge, which answers `200` when there is nothing to reverse.
 *
 * Commutative: two charges to one account commute, because each is a
 * conditional `$inc` within the limit rather than a read-modify-write.
 */
export const salesChargeAccount = defineFragment({
  id: 'sales.charge-account',
  version: 1,
  module: 'sales-management',
  kind: 'compensatable',
  participant: PARTICIPANT,
  call: { method: 'POST', path: '/api/customer-account/charge' },
  compensation: { method: 'DELETE', path: '/api/customer-account/charge/:id' },
  cardinality: 'perVendor',
  isolation: 'commutative',
  consumes: { orderId: Schema.String, orderNumber: Schema.String },
  provides: { paymentReference: PaymentReference },
  contract: {
    input: openStruct({
      customerId: Schema.NonEmptyString,
      orderId: Schema.NonEmptyString,
      orderNumber: Schema.optional(Schema.String),
      amount: Schema.Number,
      currency: Schema.NonEmptyString,
    }),
    output: openStruct({ id: PaymentReference }),
    failure: participantRefusal([
      'invalidBody',
      'notFound',
      'creditLimitExceeded',
      'customerRetired',
      'accountCurrencyMismatch',
    ]),
  },
});

/** Every sales fragment, for the flow catalog. */
export const SALES_FRAGMENTS = [salesChargeAccount] as const;
