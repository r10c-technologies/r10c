import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/** The code a storefront checkout from a seller who does not ship answers. */
export const VENDOR_DOES_NOT_SHIP = 'vendorDoesNotShip';

/**
 * A storefront basket naming a seller not provisioned for
 * `shipping-order-management`. Refused at the start, by the coordinator, from
 * the entitlements it verified: before this, such a sale became an order with
 * no shipment, which nothing would ever move
 * ([ADR 0076](../../../../../docs/adr/0076-delivery-destination-buyer-contact-and-the-way-back.md) §3).
 */
export class VendorDoesNotShip extends Failure.declined<VendorDoesNotShip>()(
  'VendorDoesNotShip',
  VENDOR_DOES_NOT_SHIP,
  { vendorId: Schema.String },
  {
    message: ({ vendorId }) =>
      `vendor ${vendorId} does not ship, so it cannot sell on the storefront`,
  },
) {}

/** The code a checkout paying by link a seller who takes none answers. */
export const VENDOR_DOES_NOT_TAKE_LINKS = 'vendorDoesNotTakeLinks';

/**
 * A basket paying a seller by payment link when the published vendor says that
 * seller takes none. Refused at the start, by the coordinator, from what it
 * verified — never from the caller's word (ADR 0081 §1).
 */
export class VendorDoesNotTakeLinks extends Failure.declined<VendorDoesNotTakeLinks>()(
  'VendorDoesNotTakeLinks',
  VENDOR_DOES_NOT_TAKE_LINKS,
  { vendorId: Schema.String },
  {
    message: ({ vendorId }) => `vendor ${vendorId} does not take payment links`,
  },
) {}

/** The code a checkout from a suspended seller answers. */
export const VENDOR_SUSPENDED = 'vendorSuspended';

/**
 * A basket naming a seller the operator suspended (ADR 0097). Refused at the
 * start, by the coordinator, from the published vendor it verified: the
 * storefront stops showing a suspended seller, but a basket built before the
 * suspension, or a till left open, still names it.
 */
export class VendorSuspended extends Failure.declined<VendorSuspended>()(
  'VendorSuspended',
  VENDOR_SUSPENDED,
  { vendorId: Schema.String },
  { message: ({ vendorId }) => `vendor ${vendorId} is suspended` },
) {}

/** The code a checkout of an offering the operator holds answers. */
export const OFFERING_HELD = 'offeringHeld';

/**
 * A basket naming an offering the platform's operator holds (ADR 0099).
 * Refused at the start, by the coordinator, from the hold record it read: the
 * storefront stops showing a held offering, but a basket built before the
 * hold, or a till's line, still names it.
 */
export class OfferingHeld extends Failure.declined<OfferingHeld>()(
  'OfferingHeld',
  OFFERING_HELD,
  { offeringId: Schema.String },
  { message: ({ offeringId }) => `offering ${offeringId} is held` },
) {}

/** The code a buyer asking for credit they do not hold answers. */
export const BUYER_NOT_LINKED = 'buyerNotLinked';

/**
 * A buyer asking for something only a vendor's linked customer has — buying
 * on account from a vendor whose customer they are not, or no longer are
 * (ADR 0093 §4). Refused by the coordinator before anything is composed, and
 * again by the charge where the customer is stored, so an unlink between the
 * two undoes the sale rather than billing a record no longer the buyer's.
 */
export class BuyerNotLinked extends Failure.forbidden<BuyerNotLinked>()(
  'BuyerNotLinked',
  BUYER_NOT_LINKED,
  { vendorId: Schema.String },
  {
    message: ({ vendorId }) =>
      `this buyer is not a customer of "${vendorId}" with an account`,
  },
) {}
