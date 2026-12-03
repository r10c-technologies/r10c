import { Failure } from '@entifix/core';

/**
 * An invitation that is not one this vendor issued, was already redeemed, or
 * has expired (ADR 0093 §3). One refusal for the three: telling them apart
 * would tell a guesser which tokens were ever real.
 */
export class BuyerInviteInvalid extends Failure.conflict<BuyerInviteInvalid>()(
  'BuyerInviteInvalid',
  'buyerInviteInvalid',
  {},
  { message: () => 'the invitation is not valid any more' },
) {}

/**
 * The buyer is already this vendor's customer through another record, or the
 * record is already another buyer's (ADR 0093 §3): one customer per buyer per
 * vendor, and one buyer per customer.
 */
export class BuyerAlreadyLinked extends Failure.conflict<BuyerAlreadyLinked>()(
  'BuyerAlreadyLinked',
  'buyerAlreadyLinked',
  {},
  {
    message: () =>
      'this account is already linked to a customer of this seller',
  },
) {}

/** A buyer with no account at a vendor (ADR 0093 §4): the coordinator's refusal too. */
export { BuyerNotLinked } from '@r10c/business-ts-flow-contracts';

/**
 * A session with no party record asking for a buyer's own records (ADR 0093
 * §5): every storefront sign-in creates one, so this is a back-office account
 * that never bought anything — there is nobody to link.
 */
export class BuyerPartyMissing extends Failure.forbidden<BuyerPartyMissing>()(
  'BuyerPartyMissing',
  'buyerPartyMissing',
  {},
  { message: () => 'this session holds no buyer to link' },
) {}
