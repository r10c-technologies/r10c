import { EntityRepositoryFactoryTag } from '@entifix/business';
import { serializeEntity, Unavailable } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { BuyerLink } from '../../entities/buyer-link/index.js';
import { Customer } from '../../entities/customer/index.js';
import {
  BuyerAlreadyLinked,
  BuyerInviteInvalid,
  BuyerNotLinked,
  BuyerPartyMissing,
} from '../../failures/buyer-link-failures.js';
import {
  BuyerLinksTag,
  InviteValidityHoursTag,
  StorefrontOriginTag,
} from '../../ports/buyer-links.js';
import { CustomerLedgerTag } from '../../ports/customer-ledger.js';
import {
  type StatementMail,
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer.js';
import { makeInMemoryBuyerLinks } from '../../testing/in-memory-buyer-links.js';
import { makeInMemoryCustomerLedger } from '../../testing/in-memory-customer-ledger.js';
import { receivablesDialsLayer } from '../../testing/receivables-dials.js';
import {
  composeInviteMail,
  inviteDigestOf,
  inviteUrlOf,
  newInviteToken,
} from '../../values/buyer-invite.js';
import { chargeAccount } from '../customer-account/account-flows.js';
import {
  buyerAccounts,
  buyerStatement,
  buyerTerms,
  INVITE_BUYER,
  InviteBuyerUC,
  REDEEM_BUYER_LINK,
  RedeemBuyerLinkUC,
  UNLINK_BUYER,
  UNLINK_BUYER_LINK,
  UnlinkBuyerLinkUC,
  UnlinkBuyerUC,
} from './buyer-link.js';

const AT = new Date('2026-12-03T12:00:00Z');

const world = (mail: { failing: boolean } = { failing: false }) => {
  const sent: StatementMail[] = [];
  const ledger = makeInMemoryCustomerLedger();
  const links = makeInMemoryBuyerLinks();
  const customer = (id: string, fields: object) =>
    Object.assign(new Customer(`Cliente ${id}`), { id, ...fields });
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () =>
        Effect.succeed(
          makeInMemoryEntityRepository([
            customer('k-1', {
              email: ' ana@example.com ',
              prices: [{ offeringId: 'o-1', amount: 400 }],
            }),
            customer('k-2', {}),
            customer('k-3', { email: 'x@example.com', status: 'retired' }),
            customer('k-4', { email: 'luis@example.com' }),
          ]),
        ),
    } as never),
    Layer.succeed(CustomerLedgerTag, ledger),
    Layer.succeed(BuyerLinksTag, links),
    Layer.succeed(InviteValidityHoursTag, 72),
    Layer.succeed(StorefrontOriginTag, 'https://shop.test'),
    receivablesDialsLayer(),
    Layer.succeed(VendorNamesTag, {
      nameOf: () => Effect.succeed('Ferretería Sol'),
    }),
    Layer.succeed(StatementMailerTag, {
      send: composed =>
        mail.failing
          ? Effect.fail(new Unavailable({ dependency: 'smtp' }))
          : Effect.sync(() => void sent.push(composed)),
    }),
  );
  const run = <A, E>(effect: Effect.Effect<A, E, never>) =>
    Effect.runPromise(effect);
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>;
  const ok = <A, E, R>(effect: Effect.Effect<A, E, R>) => run(provide(effect));
  const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    run(Effect.flip(provide(effect)));
  const tokenOf = (mail: StatementMail | undefined) =>
    new URL(/https:\S+/.exec(mail?.text ?? '')?.[0] as string).searchParams.get(
      't',
    ) as string;
  const invite = (id = 'k-1') =>
    InviteBuyerUC.run({ organizationId: 'org-1', id, payload: {}, at: AT });
  const redeem = (token: string, partyId = 'party-ana') =>
    RedeemBuyerLinkUC.run({
      partyId,
      payload: { vendorId: 'org-1', token },
      at: AT,
    });
  return { sent, ledger, ok, refused, tokenOf, invite, redeem, mail };
};

describe('the buyer link (ADR 0093 §3)', () => {
  it('derives its permissions from the verbs', () => {
    expect([
      INVITE_BUYER,
      UNLINK_BUYER,
      REDEEM_BUYER_LINK,
      UNLINK_BUYER_LINK,
    ]).toEqual([
      'sales-management:customer:invite-buyer',
      'sales-management:customer:unlink-buyer',
      'sales-management:buyer-link:redeem',
      'sales-management:buyer-link:unlink',
    ]);
  });

  it('mails a one-time link to the address on file, valid for the dial', async () => {
    const { ok, sent, tokenOf } = world();
    await ok(world().invite());
    await ok(
      InviteBuyerUC.run({
        organizationId: 'org-1',
        id: 'k-1',
        payload: {},
        at: AT,
      }),
    );

    expect(sent[0]).toMatchObject({ to: 'ana@example.com' });
    expect(sent[0]?.text).toContain(
      'https://shop.test/es/account/link?v=org-1&t=',
    );
    expect(tokenOf(sent[0])).toHaveLength(32);
  });

  it('keeps the mailed link working when a re-send cannot be mailed', async () => {
    const { ok, refused, sent, tokenOf, invite, redeem, mail } = world();
    await ok(invite());
    mail.failing = true;
    expect((await refused(invite()))._tag).toBe('Unavailable');
    mail.failing = false;

    expect(await ok(redeem(tokenOf(sent[0])))).toEqual({ customerId: 'k-1' });
  });

  it('refuses to invite nobody, a retired customer or one with no email', async () => {
    const { refused, invite } = world();
    expect((await refused(invite('k-9')))._tag).toBe('NotFound');
    expect((await refused(invite('k-3')))._tag).toBe('CustomerRetired');
    expect((await refused(invite('k-2')))._tag).toBe('CustomerEmailMissing');
  });

  it('links on redemption, lists the account, and reads terms and statement from the vendor', async () => {
    const { ok, refused, ledger, sent, tokenOf, invite, redeem } = world();
    await ok(invite());
    expect(await ok(redeem(tokenOf(sent[0])))).toEqual({ customerId: 'k-1' });
    await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 5_000, 'GTQ'));

    const [account] = await ok(buyerAccounts('party-ana'));
    expect(account).toBeInstanceOf(BuyerLink);
    expect(serializeEntity(BuyerLink, account as BuyerLink)).toMatchObject({
      id: 'org-1',
      vendorName: 'Ferretería Sol',
      balance: 0,
      available: 5_000,
      currency: 'GTQ',
    });
    expect(await ok(buyerTerms('org-1', 'party-ana'))).toEqual({
      customerId: 'k-1',
      name: 'Cliente k-1',
      prices: [expect.objectContaining({ offeringId: 'o-1', amount: 400 })],
      available: 5_000,
      currency: 'GTQ',
    });
    expect(
      (await ok(buyerStatement('org-1', 'party-ana', AT))).customerId,
    ).toBe('k-1');
    expect(await refused(buyerTerms('org-1', 'party-bob'))).toBeInstanceOf(
      BuyerNotLinked,
    );
    expect(
      await refused(buyerStatement('org-1', 'party-bob', AT)),
    ).toBeInstanceOf(BuyerNotLinked);
  });

  it('refuses a spent or unknown invitation, and a second customer for one buyer', async () => {
    const { ok, refused, sent, tokenOf, invite, redeem } = world();
    await ok(invite());
    await ok(redeem(tokenOf(sent[0])));

    expect(await refused(redeem(tokenOf(sent[0]), 'party-bob'))).toBeInstanceOf(
      BuyerInviteInvalid,
    );
    expect(await refused(redeem('forged'))).toBeInstanceOf(BuyerInviteInvalid);
    await ok(invite());
    expect(await refused(redeem(tokenOf(sent[1]), 'party-bob'))).toBeInstanceOf(
      BuyerAlreadyLinked,
    );
  });

  it('charges a storefront sale only while its buyer is the customer, and the till freely', async () => {
    const { ok, refused, ledger, sent, tokenOf, invite, redeem } = world();
    await ok(invite());
    await ok(redeem(tokenOf(sent[0])));
    await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 5_000, 'GTQ'));
    const charge = (orderId: string, partyId?: string) =>
      chargeAccount(
        'org-1',
        {
          customerId: 'k-1',
          orderId,
          amount: 100,
          currency: 'GTQ',
          ...(partyId === undefined ? {} : { partyId }),
        },
        undefined,
      );

    expect((await ok(charge('o-1', 'party-ana'))).amount).toBe(100);
    expect((await ok(charge('o-2'))).amount).toBe(100);
    expect(await refused(charge('o-3', 'party-bob'))).toBeInstanceOf(
      BuyerNotLinked,
    );

    // Either side ends the link; what is owed stays owed.
    expect(
      await ok(UnlinkBuyerLinkUC.run({ partyId: 'party-ana', id: 'org-1' })),
    ).toBe(true);
    expect(await refused(charge('o-4', 'party-ana'))).toBeInstanceOf(
      BuyerNotLinked,
    );
    expect(await ok(buyerAccounts('party-ana'))).toEqual([]);
    expect(
      (await Effect.runPromise(ledger.account('org-1', 'k-1')))?.balance,
    ).toBe(200);
  });

  it('lets the vendor end the link, and refuses a customer they do not have', async () => {
    const { ok, refused, sent, tokenOf, invite, redeem } = world();
    await ok(invite());
    await ok(redeem(tokenOf(sent[0])));

    expect(
      (await ok(UnlinkBuyerUC.run({ organizationId: 'org-1', id: 'k-1' }))).id,
    ).toBe('k-1');
    expect(await ok(buyerAccounts('party-ana'))).toEqual([]);
    expect(
      (await refused(UnlinkBuyerUC.run({ organizationId: 'org-1', id: 'k-9' })))
        ._tag,
    ).toBe('NotFound');
  });

  it('answers no credit and no prices before the vendor opens an account', async () => {
    const { ok, sent, tokenOf, invite, redeem } = world();
    await ok(invite('k-4'));
    await ok(redeem(tokenOf(sent[0]), 'party-luis'));

    expect(await ok(buyerTerms('org-1', 'party-luis'))).toEqual({
      customerId: 'k-4',
      name: 'Cliente k-4',
      prices: [],
      available: 0,
      currency: undefined,
    });
    const [account] = await ok(buyerAccounts('party-luis'));
    expect(account).toMatchObject({ balance: 0, available: 0, currency: '' });
  });

  it('gives a retired customer no terms, though the link stands', async () => {
    const { refused } = world();
    const retired = Layer.succeed(BuyerLinksTag, {
      ...makeInMemoryBuyerLinks(),
      customerOfParty: () => Effect.succeed('k-3'),
    });
    expect(
      await refused(
        buyerTerms('org-1', 'party-x').pipe(Effect.provide(retired)),
      ),
    ).toBeInstanceOf(BuyerNotLinked);
  });

  it('drops an index row the vendor’s record does not confirm', async () => {
    const { ok } = world();
    const stale = Layer.succeed(BuyerLinksTag, {
      ...makeInMemoryBuyerLinks(),
      vendorsOf: () =>
        Effect.succeed([{ organizationId: 'org-1', customerId: 'k-1' }]),
      customerOfParty: () => Effect.succeed(undefined),
    });
    expect(
      await ok(buyerAccounts('party-ana').pipe(Effect.provide(stale))),
    ).toEqual([]);
  });

  it('refuses a session with no party by name', () => {
    expect(new BuyerPartyMissing({}).code).toBe('buyerPartyMissing');
    expect(new BuyerPartyMissing({}).message).toBe(
      'this session holds no buyer to link',
    );
    const link = new BuyerLink();
    link.id = 'org-2';
    expect(link.id).toBe('org-2');
    expect(new BuyerInviteInvalid({}).message).toBe(
      'the invitation is not valid any more',
    );
    expect(new BuyerAlreadyLinked({}).message).toBe(
      'this account is already linked to a customer of this seller',
    );
  });
});

describe('the invitation values', () => {
  it('stores a digest, never the token, and points at the storefront page', () => {
    const token = newInviteToken();
    expect(inviteDigestOf(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(inviteDigestOf(token)).not.toContain(token);
    expect(inviteUrlOf('https://shop.test', 'en', 'org 1', 'a&b')).toBe(
      'https://shop.test/en/account/link?v=org+1&t=a%26b',
    );
  });

  it('writes the invitation with or without the vendor’s name, escaping the HTML', () => {
    const mail = composeInviteMail({
      to: 'a@b.c',
      name: '<Ana>',
      vendorName: '  ',
      url: 'https://shop.test/x?a=1&b=2',
      expiresAt: AT,
      language: 'en',
    });
    expect(mail.subject).toBe('You are invited to buy on your account');
    expect(mail.text).toContain('Hello, <Ana>:');
    expect(mail.html).toContain('Hello, &lt;Ana&gt;:');
    expect(mail.html).toContain('<a href="https://shop.test/x?a=1&amp;b=2">');
    expect(
      composeInviteMail({
        to: 'a@b.c',
        name: 'Ana',
        vendorName: undefined,
        url: 'https://shop.test/x',
        expiresAt: AT,
        language: 'es',
      }).text,
    ).toContain('Un vendedor te invita');
  });
});
