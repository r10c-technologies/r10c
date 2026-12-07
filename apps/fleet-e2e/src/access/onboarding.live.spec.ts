import { randomUUID } from 'node:crypto';

import { afterAll, expect, it } from 'vitest';

import {
  eventually,
  FLEET,
  HARDWARE,
  itemsOf,
  operatorBearer,
  PHONE,
  sellable,
  startCheckout,
} from '../support/lab';
import { MAILBOX, mailsFor } from '../support/mail';

/**
 * A shop opened and suspended on the real fleet
 * ([ADR 0097](../../../../docs/adr/0097-an-operator-onboards-a-shop-and-suspends-one.md)):
 * the operator onboards a shop and its admin is invited by the identity
 * provider; a suspended shop leaves the storefront, its checkout is refused
 * and its members' sessions end; reinstating it puts all of that back.
 *
 * The suspension is of the seeded phone store — a shop with offerings on the
 * storefront is the only one whose disappearance can be seen — and it is
 * reinstated whatever happens.
 */
const post = async (path: string, body: unknown = {}) =>
  fetch(`${FLEET.auth}/api/organization${path}`, {
    method: 'POST',
    headers: {
      authorization: await operatorBearer(),
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    body: JSON.stringify(body),
  });

const dataOf = async <A>(res: Response): Promise<A> => {
  const body = (await res.json()) as { data?: A } & A;
  return body.data ?? body;
};

const offeringsOf = async (vendorId: string) => {
  const res = await fetch(
    `${FLEET.marketplace}/api/published-offering?rsql=${encodeURIComponent(`vendorId==${vendorId}`)}`,
  );
  expect(res.status).toBe(200);
  return (await dataOf<{ items?: unknown[] } | unknown[]>(res)) as
    { items?: unknown[] } | unknown[];
};
const countOf = (page: { items?: unknown[] } | unknown[]) =>
  itemsOf(page).length;

afterAll(async () => {
  await post(`/${PHONE.organizationId}/reinstate`);
});

it('opens a shop with its modules and its first admin, and invites them', async () => {
  const slug = `tienda-${randomUUID().slice(0, 8)}`;
  const email = `${slug}@example.test`;

  const res = await post('/onboard', {
    name: 'Tienda de prueba',
    slug,
    domains: ['stock-management', 'sales-management'],
    adminEmail: email,
    adminDisplayName: 'Dueña de prueba',
  });

  expect(res.status).toBe(200);
  const opened = await dataOf<{ organizationId: string }>(res);
  const read = await fetch(
    `${FLEET.auth}/api/organization/${opened.organizationId}`,
    { headers: { authorization: await operatorBearer() } },
  );
  expect(read.status).toBe(200);
  expect(await dataOf(read)).toMatchObject({ slug, status: 'active' });

  // The same slug a second time is refused, never a second shop.
  const again = await post('/onboard', {
    name: 'Otra',
    slug,
    domains: ['stock-management'],
    adminEmail: `other-${email}`,
    adminDisplayName: 'Otra',
  });
  expect(again.status).toBe(409);

  if (MAILBOX !== undefined) {
    await eventually(
      () => mailsFor(email),
      mails => mails.length > 0,
      { what: `the invitation mail to ${email}` },
    );
  }
});

it('sends nothing to an admin who can already sign in, and still answers', async () => {
  // Alan set his credentials long ago; inviting him into his own shop again
  // is a repair that finds nothing to repair.
  const res = await post(`/${HARDWARE.organizationId}/invite-admin`, {
    email: 'alan@example.com',
    displayName: 'Alan',
  });

  expect(res.status).toBe(200);
  expect(await dataOf(res)).toMatchObject({
    membership: 'already-member',
    invitation: 'already-active',
  });
});

it('takes a suspended shop off the storefront and refuses its checkout, then puts it back', async () => {
  const line = await sellable(PHONE.organizationId);
  expect(countOf(await offeringsOf(PHONE.organizationId))).toBeGreaterThan(0);

  const suspended = await post(`/${PHONE.organizationId}/suspend`, {
    reason: 'live pass',
  });
  expect(suspended.status).toBe(200);

  await eventually(
    async () => countOf(await offeringsOf(PHONE.organizationId)),
    count => count === 0,
    { what: 'the suspended shop’s offerings to leave the storefront' },
  );
  const refused = await startCheckout([
    {
      vendorId: PHONE.organizationId,
      paymentMethod: 'cod',
      lines: [
        { offeringId: line.offeringId, quantity: 1, amount: line.amount },
      ],
    },
  ]);
  expect(refused.status).toBeGreaterThanOrEqual(400);
  expect(refused.problem).toMatchObject({ code: 'vendorSuspended' });

  // Suspending twice is refused: the verb is legal from active only.
  expect(
    (await post(`/${PHONE.organizationId}/suspend`, { reason: 'again' }))
      .status,
  ).toBe(409);

  const reinstated = await post(`/${PHONE.organizationId}/reinstate`);
  expect(reinstated.status).toBe(200);
  await eventually(
    async () => countOf(await offeringsOf(PHONE.organizationId)),
    count => count > 0,
    { what: 'the reinstated shop’s offerings to come back' },
  );
});
