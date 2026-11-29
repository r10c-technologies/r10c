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
