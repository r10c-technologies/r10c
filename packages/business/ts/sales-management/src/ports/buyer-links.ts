import { Context, type Effect } from 'effect';

import type {
  BuyerAlreadyLinked,
  BuyerInviteInvalid,
} from '../failures/buyer-link-failures';
import type { SalesStoreFailure } from './customer-ledger';

/** A vendor a buyer is linked to, and the customer record that links them. */
export interface BuyerLinkRow {
  readonly organizationId: string;
  readonly customerId: string;
}

/**
 * Where a storefront buyer meets a vendor's customer record (ADR 0093 §3).
 *
 * The link lives **on the vendor's record**, in the vendor's own `sales`
 * database, and carries no terms anywhere else: the control-plane index
 * answers only "which vendors is this buyer linked to", and every read of
 * what they may buy goes back to the vendor's store. The index is written
 * before the record on a link and after it on an unlink, so a crash leaves
 * an index row that points at nothing — which every reader drops — and never
 * a link the index cannot find.
 */
export interface BuyerLinks {
  /** Remember an invitation's digest on the customer; replaces an older one. */
  readonly invite: (
    organizationId: string,
    customerId: string,
    digest: string,
    expiresAt: Date,
  ) => Effect.Effect<void, SalesStoreFailure>;
  /**
   * Spend an invitation: link the customer it was issued for to `partyId`, in
   * one conditional write on the digest and its expiry.
   */
  readonly redeem: (
    organizationId: string,
    digest: string,
    partyId: string,
    at: Date,
  ) => Effect.Effect<
    { readonly customerId: string },
    BuyerInviteInvalid | BuyerAlreadyLinked | SalesStoreFailure
  >;
  /** The customer this buyer is at this vendor, if any. */
  readonly customerOfParty: (
    organizationId: string,
    partyId: string,
  ) => Effect.Effect<string | undefined, SalesStoreFailure>;
  /**
   * End a link from either side; `false` when there was none. The vendor's
   * side also withdraws an invitation not yet redeemed, so a mailed link the
   * vendor took back never links (and that alone answers `true`).
   */
  readonly unlink: (
    organizationId: string,
    by: { readonly customerId: string } | { readonly partyId: string },
  ) => Effect.Effect<boolean, SalesStoreFailure>;
  /** Every vendor this buyer is linked to, as the index has them. */
  readonly vendorsOf: (
    partyId: string,
  ) => Effect.Effect<readonly BuyerLinkRow[], SalesStoreFailure>;
}

export class BuyerLinksTag extends Context.Service<BuyerLinksTag, BuyerLinks>()(
  'BuyerLinksTag',
) {}

/** How long an invitation can be redeemed, in hours (`customer.inviteValidHours`). */
export class InviteValidityHoursTag extends Context.Service<
  InviteValidityHoursTag,
  number
>()('InviteValidityHoursTag') {}

/** The storefront's origin, which an invitation's link points at. */
export class StorefrontOriginTag extends Context.Service<
  StorefrontOriginTag,
  string
>()('StorefrontOriginTag') {}
