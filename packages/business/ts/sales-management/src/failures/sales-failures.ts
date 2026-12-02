import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * A sale through a retired channel. A channel is retired by state rather than
 * deleted, so it stays readable and pickable by anything that does not check.
 */
export class ChannelInactive extends Failure.conflict<ChannelInactive>()(
  'ChannelInactive',
  'channelInactive',
  { channelId: Schema.String },
  { message: () => 'a retired sales channel cannot take a sale' },
) {}

/**
 * A till sale through the vendor's storefront channel. A storefront sale is the
 * buyer's checkout, paid to the platform; one rung up at the counter is paid to
 * the vendor, and recorded on the storefront channel it would settle as money
 * the platform holds (ADR 0081 §5).
 */
export class ChannelNotAtCounter extends Failure.conflict<ChannelNotAtCounter>()(
  'ChannelNotAtCounter',
  'channelNotAtCounter',
  { channelId: Schema.String },
  {
    message: () =>
      'a storefront channel takes the buyer’s own checkout, never a till sale',
  },
) {}

/**
 * An offering on the till that another vendor publishes. Refused before the
 * coordinator's crossing token is presented: by the reserve, this process
 * would already hold a token that can name any organization.
 */
export class OfferingNotYours extends Failure.forbidden<OfferingNotYours>()(
  'OfferingNotYours',
  'notYours',
  { offeringId: Schema.String },
  {
    message: ({ offeringId }) =>
      `the offering "${offeringId}" is not this organization's to sell`,
  },
) {}

/**
 * A sale on account that would take a customer past their credit limit
 * (ADR 0088 §4). Refused before the checkout's commit point, so the flow
 * undoes its holds; `available` is what was free when it was refused — a hint,
 * since another till may already have moved it.
 */
export class CreditLimitExceeded extends Failure.conflict<CreditLimitExceeded>()(
  'CreditLimitExceeded',
  'creditLimitExceeded',
  {
    customerId: Schema.String,
    requested: Schema.Number,
    available: Schema.Number,
  },
  {
    message: ({ customerId, requested, available }) =>
      `${String(requested)} on account for ${customerId}, ${String(available)} available`,
  },
) {}

/**
 * Credit paid back in cash past what the customer holds (ADR 0089 §6). A
 * refund of credit never takes the balance above zero: that would be lending
 * the customer money, not giving theirs back.
 */
export class CreditRefundExceedsCredit extends Failure.conflict<CreditRefundExceedsCredit>()(
  'CreditRefundExceedsCredit',
  'creditRefundExceedsCredit',
  { customerId: Schema.String, credit: Schema.Number },
  {
    message: ({ credit }) =>
      `a credit refund cannot exceed the ${String(credit)} held`,
  },
) {}

/** A sale to, or a price list for, a customer the vendor retired. */
export class CustomerRetired extends Failure.conflict<CustomerRetired>()(
  'CustomerRetired',
  'customerRetired',
  { customerId: Schema.String },
  { message: () => 'a retired customer takes no sale' },
) {}

/** A sale on account with nobody named to owe it. */
export class CustomerRequired extends Failure.invalid<CustomerRequired>()(
  'CustomerRequired',
  'customerRequired',
  {},
  { message: () => 'a sale on account names the customer who owes it' },
) {}

/**
 * A movement in another currency than the account's. The account's currency
 * is fixed by its limit; adding quetzales to dollars would add nonsense.
 */
export class AccountCurrencyMismatch extends Failure.conflict<AccountCurrencyMismatch>()(
  'AccountCurrencyMismatch',
  'accountCurrencyMismatch',
  {
    customerId: Schema.String,
    currency: Schema.String,
    account: Schema.String,
  },
  {
    message: ({ currency, account }) =>
      `the account is kept in ${account}, not ${currency}`,
  },
) {}

/** Why a customer's price list was refused, and at which offering. */
export const CustomerPricesProblems = [
  'tooMany',
  'duplicate',
  'unpublished',
  'notYours',
] as const;

export class CustomerPricesInvalid extends Failure.invalid<CustomerPricesInvalid>()(
  'CustomerPricesInvalid',
  'customerPricesInvalid',
  {
    problem: Schema.Literals(CustomerPricesProblems),
    offeringId: Schema.optional(Schema.String),
  },
  {
    message: ({ problem, offeringId }) =>
      `the price list is refused (${problem}${offeringId === undefined ? '' : ` at ${offeringId}`})`,
  },
) {}

/**
 * A statement asked to be mailed to a customer with no address to mail it to
 * (ADR 0088 §9). Refused rather than sent nowhere: the vendor records the
 * customer's email first.
 */
export class CustomerEmailMissing extends Failure.conflict<CustomerEmailMissing>()(
  'CustomerEmailMissing',
  'customerEmailMissing',
  { customerId: Schema.String },
  { message: () => 'the customer has no email to mail a statement to' },
) {}

/**
 * An interest waiver past the interest still open on the account
 * (ADR 0091 §4). A waiver forgives interest, never the debt it was charged on.
 */
export class InterestWaiverExceedsInterest extends Failure.conflict<InterestWaiverExceedsInterest>()(
  'InterestWaiverExceedsInterest',
  'interestWaiverExceedsInterest',
  { customerId: Schema.String, interest: Schema.Number },
  {
    message: ({ interest }) =>
      `a waiver cannot exceed the ${String(interest)} of interest still charged`,
  },
) {}
