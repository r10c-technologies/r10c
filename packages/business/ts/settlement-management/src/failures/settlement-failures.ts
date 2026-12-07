import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * One vendor's lines in two currencies, on one order or in one run. There is
 * no exchange rate in this system, so a subtotal across them would be a number
 * that means nothing — and the ledger is built to be defensible in a dispute.
 * Invalid rather than transient: a redelivery carries the same lines, so the
 * bus quarantines the message instead of retrying it.
 */
export class MixedCurrencies extends Failure.invalid<MixedCurrencies>()(
  'MixedCurrencies',
  'mixedCurrencies',
  {
    vendorId: Schema.String,
    currencies: Schema.Array(Schema.String),
  },
  {
    message: ({ vendorId, currencies }) =>
      `vendor ${vendorId} has amounts in ${currencies.join(' and ')} together`,
  },
) {}

/**
 * A payout that is not owed — already disbursed, or a carried debt the
 * platform never pays out. Its own refusal rather than a stale write: two
 * operators recording one transfer leave exactly one winner, and the second is
 * told why.
 */
export class PayoutNotPending extends Failure.conflict<PayoutNotPending>()(
  'PayoutNotPending',
  'payoutNotPending',
  { payoutId: Schema.String },
  { message: ({ payoutId }) => `payout ${payoutId} is not owed` },
) {}
