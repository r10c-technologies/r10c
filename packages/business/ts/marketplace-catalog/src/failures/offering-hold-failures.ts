import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/** An offering the storefront does not list: nothing to hold. */
export class OfferingNotListed extends Failure.notFound<OfferingNotListed>()(
  'OfferingNotListed',
  'offeringNotListed',
  { offeringId: Schema.String },
  { message: ({ offeringId }) => `offering ${offeringId} is not listed` },
) {}

/** An offering already held: one hold at a time, so one release frees it. */
export class OfferingAlreadyHeld extends Failure.conflict<OfferingAlreadyHeld>()(
  'OfferingAlreadyHeld',
  'offeringAlreadyHeld',
  { offeringId: Schema.String },
  { message: ({ offeringId }) => `offering ${offeringId} is already held` },
) {}

/**
 * A hold no longer in force, released by someone else first: the store's
 * answer to two releases racing. The verb is offered only on a hold in
 * force; a release is final, and a new hold is a new record.
 */
export class HoldNotInForce extends Failure.conflict<HoldNotInForce>()(
  'HoldNotInForce',
  'holdNotInForce',
  { holdId: Schema.String },
  { message: ({ holdId }) => `hold ${holdId} is no longer in force` },
) {}
