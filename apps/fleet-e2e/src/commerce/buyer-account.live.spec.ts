import { randomBytes, randomUUID } from 'node:crypto';

import {
  capability,
  closeMongo,
  FLEET,
  HARDWARE,
  offeringIdOf,
  present,
  sellable,
  settled,
  startCheckout,
  tokenFor,
  vendorBearer,
} from '../support/lab';
import { MAILBOX, mailsFor, mailText } from '../support/mail';

/**
 * A storefront buyer buying on a vendor's account, on the real fleet
 * ([ADR 0093](../../../../docs/adr/0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md)):
 * the hardware store invites a customer, the buyer redeems the mailed token
 * signed in, buys at the customer's own price on account, a burst of
 * storefront sales never passes the limit together, and once the link ends a
 * sale on account is refused.
 *
 * The buyer's session is minted with the key auth-service signs with, as a
 * shop sign-in would hold it — the `buyer` role, a party, no organization.
 * The hosted login is the browser's to drive.
 */
afterAll(closeMongo);

const BURST = Number(process.env['LIVE_RACE_CLICKS'] ?? 6);
/** Cable THHN #12, Q5.99 the metre on the list. */
const CABLE = offeringIdOf(HARDWARE, 'cable-thhn-12');
/** Two metres, in the metre's scale. */
const TWO_METRES = 2000;
/** The customer's own price, below the list's. */
const OWN_PRICE = 520;
const LIST_PRICE = 599;

const key = () => `"${randomBytes(16).toString('hex')}"`;
const run = randomUUID().slice(0, 8);
const email = `buyer-${run}@correo.test`;
const partyId = `party-live-${run}`;

const vendor = () => vendorBearer(HARDWARE.organizationId);
const buyer = async (party = partyId) =>
  `Bearer ${await tokenFor({
    userId: `user-${party}`,
    roles: ['buyer'],
    partyId: party,
    partyRole: 'customer',
  })}`;

const asVendor = async (path: string, body: unknown) => {
  const res = await fetch(`${FLEET.sales}${path}`, {
    method: 'POST',
    headers: {
      authorization: await vendor(),
      'content-type': 'application/json',
      'idempotency-key': key(),
    },
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as { data?: { id?: string } };
  expect(res.status, `${path}: ${JSON.stringify(payload)}`).toBeLessThan(300);
  return payload;
};

/** A storefront sale of two metres of cable on account. */
const buyOnAccount = (token: string | undefined) =>
  startCheckout(
    [
      {
        vendorId: HARDWARE.organizationId,
        paymentMethod: 'account',
        lines: [
          { offeringId: CABLE, quantity: TWO_METRES, amount: LIST_PRICE },
        ],
      },
    ],
    token,
  );

const links = async () => {
  const res = await fetch(`${FLEET.sales}/api/buyer-link`, {
    headers: { authorization: await buyer() },
  });
  expect(res.status).toBe(200);
  return (
    (await res.json()) as {
      links: {
        vendorId: string;
        balance: number;
        available: number;
      }[];
    }
  ).links;
};

it.runIf(MAILBOX !== undefined)(
  'links a buyer by a mailed invitation, sells on account at their price, never past the limit, and refuses once unlinked',
  async () => {
    // The vendor's customer, with their own price and a limit for four sales.
    const created = await asVendor('/api/customer', {
      meta: { type: 'entity', entity: 'customer' },
      data: {
        name: `Comprador ${run}`,
        taxIdType: 'cf',
        email,
        status: 'active',
      },
    });
    const customerId = present(created.data?.id, 'the customer');
    await asVendor(`/api/customer/${customerId}/set-prices`, {
      prices: [{ offeringId: CABLE, amount: OWN_PRICE }],
    });
    await asVendor(`/api/customer/${customerId}/set-credit-limit`, {
      creditLimit: 4 * 2 * OWN_PRICE,
      currency: 'GTQ',
    });

    // Not linked yet: a sale on account is refused, signed in or not.
    const token = (await buyer()).slice('Bearer '.length);
    expect((await buyOnAccount(token)).status).toBe(403);
    expect((await buyOnAccount(undefined)).status).toBe(403);

    // Invited by mail, and redeemed once, signed in.
    await asVendor(`/api/customer/${customerId}/invite-buyer`, {});
    const [mail] = await mailsFor(email);
    const text = await mailText(present(mail, 'the invitation').ID);
    const url = new URL(present(/https?:\S+/.exec(text)?.[0], 'the link'));
    const redeem = (party = partyId) =>
      buyer(party).then(authorization =>
        fetch(`${FLEET.sales}/api/buyer-link/redeem`, {
          method: 'POST',
          headers: {
            authorization,
            'content-type': 'application/json',
            'idempotency-key': key(),
          },
          body: JSON.stringify({
            vendorId: url.searchParams.get('v'),
            token: url.searchParams.get('t'),
          }),
        }),
      );
    expect((await redeem()).status).toBe(200);
    // Redelivered, it answers what the first did.
    expect((await redeem()).status).toBe(200);
    // Spent for anybody else: the one refusal for every bad token.
    const again = await redeem(`${partyId}-other`);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe(
      'buyerInviteInvalid',
    );
    expect(await links()).toEqual([
      expect.objectContaining({
        vendorId: HARDWARE.organizationId,
        balance: 0,
      }),
    ]);

    // One sale on account, priced at the customer's own price.
    const first = await buyOnAccount(token);
    expect(first.status, JSON.stringify(first.problem)).toBe(202);
    expect(
      (await settled(first.flowId, { capability: first.capability })).state,
    ).toBe('completed');
    expect((await links())[0]?.balance).toBe(2 * OWN_PRICE);

    // A burst against what is left — room for three more — passes three.
    const burst = await Promise.all(
      Array.from({ length: BURST }, () => buyOnAccount(token)),
    );
    const outcomes = await Promise.all(
      burst.map(started =>
        started.status === 202
          ? settled(started.flowId, { capability: started.capability }).then(
              status => status.state,
            )
          : Promise.resolve('refused'),
      ),
    );
    expect(
      outcomes.filter(state => state === 'completed'),
      JSON.stringify(outcomes),
    ).toHaveLength(Math.min(3, BURST));
    const [after] = await links();
    expect(after?.balance).toBe((1 + Math.min(3, BURST)) * 2 * OWN_PRICE);
    expect(after?.available).toBe((3 - Math.min(3, BURST)) * 2 * OWN_PRICE);

    // The buyer ends the link: the debt stays, the credit does not.
    const unlinked = await fetch(
      `${FLEET.sales}/api/buyer-link/${HARDWARE.organizationId}/unlink`,
      { method: 'POST', headers: { authorization: await buyer() } },
    );
    expect(unlinked.status).toBe(200);
    expect(await links()).toEqual([]);
    const refused = await buyOnAccount(token);
    expect(refused.status).toBe(403);
    expect((refused.problem as { code?: string }).code).toBe('buyerNotLinked');
  },
  300_000,
);

/**
 * Mi cuenta opens one of the buyer's receipts (#826, ADR 0076 §6): the buyer's
 * own session mints a one-time link for a group their party placed, which the
 * storefront redeems in place — re-keying the receipt, as a mailed link does,
 * so the nonce the checkout browser held no longer opens it.
 */
it('opens a receipt the buyer placed, from their own session only, and re-keys it', async () => {
  const party = `party-receipt-${run}`;
  const token = (await buyer(party)).slice('Bearer '.length);
  const offering = await sellable(HARDWARE.organizationId, 1);
  const checkout = await startCheckout(
    [
      {
        vendorId: HARDWARE.organizationId,
        paymentMethod: 'cod',
        lines: [
          {
            offeringId: offering.offeringId,
            quantity: 1,
            amount: offering.amount,
          },
        ],
      },
    ],
    token,
  );
  expect(checkout.status, JSON.stringify(checkout.problem)).toBe(202);
  await settled(checkout.flowId, { capability: checkout.capability });

  const open = async (authorization: string) =>
    fetch(`${FLEET.order}/api/checkout-group/${checkout.flowId}/open-receipt`, {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/json',
        'idempotency-key': key(),
      },
      body: '{}',
    });
  const readReceipt = (nonce: string) =>
    fetch(
      `${FLEET.order}/api/checkout-group/${checkout.flowId}/buyer-receipt`,
      { headers: { 'x-cancel-nonce': nonce } },
    );

  // Another buyer's session finds nothing there.
  expect((await open(await buyer(`party-other-${run}`))).status).toBe(404);

  const opened = await open(`Bearer ${token}`);
  expect(opened.status).toBe(200);
  const { token: link } = (await opened.json()) as { token: string };

  const fresh = capability();
  const redeemed = await fetch(`${FLEET.order}/api/checkout-group/access`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key() },
    body: JSON.stringify({ token: link, capabilityDigest: fresh.digest }),
  });
  expect(redeemed.status).toBeLessThan(300);

  expect((await readReceipt(fresh.nonce)).status).toBe(200);
  expect((await readReceipt(checkout.capability.nonce)).status).toBe(401);
});
