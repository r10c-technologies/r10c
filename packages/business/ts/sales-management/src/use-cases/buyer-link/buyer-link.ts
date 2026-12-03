import { permissionForUseCase } from '@entifix/authz';
import { type EntityId, NotFound, Unavailable, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { BuyerLink } from '../../entities/buyer-link';
import { Customer } from '../../entities/customer';
import {
  BuyerAlreadyLinked,
  BuyerInviteInvalid,
  BuyerNotLinked,
} from '../../failures/buyer-link-failures';
import {
  CustomerEmailMissing,
  CustomerRetired,
} from '../../failures/sales-failures';
import {
  BuyerLinksTag,
  InviteValidityHoursTag,
  StorefrontOriginTag,
} from '../../ports/buyer-links';
import { CustomerLedgerTag } from '../../ports/customer-ledger';
import {
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer';
import {
  composeInviteMail,
  inviteDigestOf,
  inviteUrlOf,
  newInviteToken,
} from '../../values/buyer-invite';
import type { CustomerPrice } from '../../values/customer-price';
import { customerOf, statementOf } from '../customer-account/account-flows';

/** The language the invitation is written in: the vendor's. */
export const InviteBuyerPayload = Schema.Struct({
  language: Schema.optional(Schema.Literals(['es', 'en'])),
});
export type InviteBuyerPayload = typeof InviteBuyerPayload.Type;

/**
 * Invite a customer to link their storefront account (ADR 0093 §3): a
 * one-time link mailed to the address **on file** — never one the request
 * names — so a vendor cannot hand a customer's account to somebody else. A new
 * invitation replaces the last; the token is never stored, only its digest.
 */
@useCase({
  entity: Customer,
  key: 'invite-buyer',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.inviteBuyer',
  payload: InviteBuyerPayload,
  form: 'buyer-invite',
  errors: [NotFound, CustomerRetired, CustomerEmailMissing, Unavailable],
})
export class InviteBuyerUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: InviteBuyerPayload;
    readonly at: Date;
  }) {
    return Effect.gen(function* () {
      const customerId = String(input.id);
      const customer = yield* customerOf(input.organizationId, customerId);
      if (customer === undefined)
        return yield* new NotFound({ entity: 'customer' });
      if (customer.status !== 'active')
        return yield* new CustomerRetired({ customerId });
      const to = customer.email?.trim() ?? '';
      if (to === '') return yield* new CustomerEmailMissing({ customerId });

      const token = newInviteToken();
      const hours = yield* InviteValidityHoursTag;
      const expiresAt = new Date(input.at.getTime() + hours * 3_600_000);
      const language = input.payload.language ?? 'es';
      yield* (yield* StatementMailerTag).send(
        composeInviteMail({
          to,
          name: customer.name,
          vendorName: yield* (yield* VendorNamesTag).nameOf(
            input.organizationId,
          ),
          url: inviteUrlOf(
            yield* StorefrontOriginTag,
            language,
            input.organizationId,
            token,
          ),
          expiresAt,
          language,
        }),
      );
      // Stored only once the mail is accepted: a re-send that fails to mail
      // leaves the link already in the customer's inbox working.
      yield* (yield* BuyerLinksTag).invite(
        input.organizationId,
        customerId,
        inviteDigestOf(token),
        expiresAt,
      );
      return customer;
    });
  }
}

/** The permission this use case derives. Import it; never retype a verb. */
export const INVITE_BUYER = permissionForUseCase(InviteBuyerUC);

/**
 * End a customer's storefront link from the vendor's side (ADR 0093 §3). What
 * they owe stays owed; only buying on account online ends.
 */
@useCase({
  entity: Customer,
  key: 'unlink-buyer',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.unlinkBuyer',
  errors: [NotFound],
})
export class UnlinkBuyerUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
  }) {
    return Effect.gen(function* () {
      const customerId = String(input.id);
      const customer = yield* customerOf(input.organizationId, customerId);
      if (customer === undefined)
        return yield* new NotFound({ entity: 'customer' });
      yield* (yield* BuyerLinksTag).unlink(input.organizationId, {
        customerId,
      });
      return customer;
    });
  }
}

export const UNLINK_BUYER = permissionForUseCase(UnlinkBuyerUC);

/** The vendor whose invitation it is, and the token the buyer was mailed. */
export const RedeemBuyerLinkPayload = Schema.Struct({
  vendorId: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
});
export type RedeemBuyerLinkPayload = typeof RedeemBuyerLinkPayload.Type;

/**
 * A signed-in buyer redeems a vendor's invitation (ADR 0093 §3). The party is
 * the verified session's, never a member of the request; the token is spent
 * once, before it expires, and links one customer to one buyer.
 */
@useCase({
  entity: BuyerLink,
  key: 'redeem',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:buyer-link.useCases.redeem',
  payload: RedeemBuyerLinkPayload,
  errors: [BuyerInviteInvalid, BuyerAlreadyLinked],
})
export class RedeemBuyerLinkUC {
  static run(input: {
    readonly partyId: string;
    readonly payload: RedeemBuyerLinkPayload;
    readonly at: Date;
  }) {
    return Effect.flatMap(BuyerLinksTag, links =>
      links.redeem(
        input.payload.vendorId,
        inviteDigestOf(input.payload.token),
        input.partyId,
        input.at,
      ),
    );
  }
}

export const REDEEM_BUYER_LINK = permissionForUseCase(RedeemBuyerLinkUC);

/**
 * A buyer ends their own link with one vendor (ADR 0093 §3): what they owe
 * stays owed, and buying on account there online ends. `false` when there
 * was no link, so a second click answers the same.
 */
@useCase({
  entity: BuyerLink,
  key: 'unlink',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:buyer-link.useCases.unlink',
  errors: [],
})
export class UnlinkBuyerLinkUC {
  static run(input: { readonly partyId: string; readonly id: EntityId }) {
    return Effect.flatMap(BuyerLinksTag, links =>
      links.unlink(String(input.id), { partyId: input.partyId }),
    );
  }
}

export const UNLINK_BUYER_LINK = permissionForUseCase(UnlinkBuyerLinkUC);

/** What a linked buyer may buy on account from one vendor, and at what price. */
export interface BuyerTerms {
  readonly customerId: string;
  readonly name: string;
  readonly prices: readonly CustomerPrice[];
  readonly available: number;
  readonly currency: string | undefined;
}

/**
 * A buyer's terms at one vendor (ADR 0093 §4), read from the vendor's own
 * record: the coordinator re-prices from it and the storefront shows it. A
 * buyer with no link, a retired customer or one with no account yet has no
 * terms, and the refusal names the vendor.
 */
export const buyerTerms = (organizationId: string, partyId: string) =>
  Effect.gen(function* () {
    const links = yield* BuyerLinksTag;
    const customerId = yield* links.customerOfParty(organizationId, partyId);
    const customer =
      customerId === undefined
        ? undefined
        : yield* customerOf(organizationId, customerId);
    if (customer === undefined || customer.status !== 'active')
      return yield* new BuyerNotLinked({ vendorId: organizationId });
    const account = yield* (yield* CustomerLedgerTag).account(
      organizationId,
      String(customer.id),
    );
    return {
      customerId: String(customer.id),
      name: customer.name,
      prices: customer.prices ?? [],
      available: account?.available ?? 0,
      currency: account?.currency,
    } satisfies BuyerTerms;
  });

/**
 * Every vendor a buyer buys on account from (ADR 0093 §5). Each row is read
 * back from the vendor's store, so an index row whose link is gone — a crash
 * between the two writes, or an unlink — is dropped rather than shown.
 */
export const buyerAccounts = (partyId: string) =>
  Effect.gen(function* () {
    const links = yield* BuyerLinksTag;
    const ledger = yield* CustomerLedgerTag;
    const names = yield* VendorNamesTag;
    const rows: BuyerLink[] = [];
    for (const row of yield* links.vendorsOf(partyId)) {
      const current = yield* links.customerOfParty(row.organizationId, partyId);
      if (current !== row.customerId) continue;
      const account = yield* ledger.account(row.organizationId, current);
      const link = new BuyerLink(row.organizationId);
      link.vendorName = yield* names.nameOf(row.organizationId);
      link.balance = account?.balance ?? 0;
      link.available = account?.available ?? 0;
      link.currency = account?.currency ?? '';
      rows.push(link);
    }
    return rows;
  });

/** A buyer's statement at one vendor, as the vendor would print it. */
export const buyerStatement = (
  organizationId: string,
  partyId: string,
  at: Date,
) =>
  Effect.gen(function* () {
    const customerId = yield* (yield* BuyerLinksTag).customerOfParty(
      organizationId,
      partyId,
    );
    if (customerId === undefined)
      return yield* new BuyerNotLinked({ vendorId: organizationId });
    return yield* statementOf(organizationId, customerId, at);
  });
