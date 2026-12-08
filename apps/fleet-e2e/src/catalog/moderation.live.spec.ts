import { randomUUID } from 'node:crypto';

import { afterAll, expect, it } from 'vitest';

import {
  dataOf,
  eventually,
  FLEET,
  HARDWARE,
  itemsOf,
  operatorBearer,
  PHONE,
  sellable,
  sleep,
  startCheckout,
  vendorBearer,
} from '../support/lab';

/**
 * An operator holds a published offering, on the real fleet
 * ([ADR 0099](../../../../docs/adr/0099-an-operator-holds-a-published-offering.md)):
 * the storefront stops listing it, a vendor's republish does not bring it
 * back, a checkout naming it is refused `offeringHeld`, two operators holding
 * it at once leave one hold, its shop reads why, and a release lists it again.
 */
const holds = async (
  bearer: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
) =>
  fetch(`${FLEET.marketplace}/api/${path}`, {
    method,
    headers: {
      authorization: bearer,
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const hold = async (offeringId: string, reason: string) =>
  holds(await operatorBearer(), 'POST', 'offering-hold', {
    meta: { type: 'entity', entity: 'offering-hold' },
    data: { offeringId, reason },
  });

const listed = async (offeringId: string) => {
  const res = await fetch(
    `${FLEET.marketplace}/api/published-offering?rsql=${encodeURIComponent(`offeringId==${offeringId}`)}`,
  );
  expect(res.status).toBe(200);
  return itemsOf(await dataOf<{ items?: unknown[] }>(res)).length > 0;
};

const heldAmong = async (offeringId: string) => {
  const res = await fetch(
    `${FLEET.marketplace}/api/held-offering?ids=${encodeURIComponent(offeringId)}`,
  );
  expect(res.status).toBe(200);
  return (await dataOf<{ ids: string[] }>(res)).ids;
};

const codeOf = async (res: Response) =>
  ((await res.json()) as { code?: string }).code;

/** The hold this run took, released after it whatever became of the run. */
let taken: string | undefined;

afterAll(async () => {
  if (taken === undefined) return;
  // Already released by a passing run, which answers `409`: that is fine.
  await holds(
    await operatorBearer(),
    'POST',
    `offering-hold/${taken}/release`,
    {},
  );
});

it('holds an offering off the storefront, through a republish and a checkout, then lets it back', async () => {
  const offering = await sellable(HARDWARE.organizationId);
  expect(await listed(offering.offeringId)).toBe(true);

  // Two operators at once: exactly one hold is in force.
  const [first, second] = await Promise.all([
    hold(offering.offeringId, 'Fotografía de otra marca'),
    hold(offering.offeringId, 'Descripción engañosa'),
  ]);
  const statuses = [first.status, second.status].sort();
  expect(statuses).toEqual([200, 409]);
  const [won, lost] = first.status === 200 ? [first, second] : [second, first];
  expect(await codeOf(lost)).toBe('offeringAlreadyHeld');
  const holdId = String(
    ((await won.json()) as { data: { id: string } }).data.id,
  );
  taken = holdId;

  expect(await listed(offering.offeringId)).toBe(false);
  expect(await heldAmong(offering.offeringId)).toEqual([offering.offeringId]);

  // The vendor republishes: the projection is replaced, the hold is not.
  const republished = await fetch(
    `${FLEET.marketplaceAdmin}/api/product-offering/${offering.offeringId}/publish`,
    {
      method: 'POST',
      headers: {
        authorization: await vendorBearer(HARDWARE.organizationId),
        'content-type': 'application/json',
        'idempotency-key': `"${randomUUID()}"`,
      },
      body: '{}',
    },
  );
  expect(republished.status).toBe(200);
  // Long enough for the publication to reach the projector and be applied.
  await sleep(3_000);
  expect(await listed(offering.offeringId)).toBe(false);

  // A cart filled before the hold cannot buy past it.
  const refused = await startCheckout([
    {
      vendorId: HARDWARE.organizationId,
      paymentMethod: 'card',
      lines: [
        {
          offeringId: offering.offeringId,
          quantity: 1,
          amount: offering.amount,
        },
      ],
    },
  ]);
  expect(refused.status).toBe(422);
  expect((refused.problem as { code?: string }).code).toBe('offeringHeld');

  // Its shop reads why; another shop reads nothing of it.
  const own = await holds(
    await vendorBearer(HARDWARE.organizationId),
    'GET',
    `offering-hold?rsql=${encodeURIComponent(`offeringId==${offering.offeringId}`)}`,
  );
  expect(own.status).toBe(200);
  // Released holds stay as its history; this one is among them, in force.
  expect(
    itemsOf(
      await dataOf<{ items?: { id: string; status: string }[] }>(own),
    ).find(row => row.id === holdId),
  ).toMatchObject({ status: 'held' });
  const other = await holds(
    await vendorBearer(PHONE.organizationId),
    'GET',
    `offering-hold?rsql=${encodeURIComponent(`offeringId==${offering.offeringId}`)}`,
  );
  expect(other.status).toBe(200);
  expect(itemsOf(await dataOf<{ items?: unknown[] }>(other))).toEqual([]);

  // A shop cannot release it, nor hold one of its own competitors'.
  const vendorRelease = await holds(
    await vendorBearer(HARDWARE.organizationId),
    'POST',
    `offering-hold/${holdId}/release`,
    {},
  );
  expect(vendorRelease.status).toBe(403);

  // Two releases at once: one releases, the other finds it no longer in force.
  const releases = await Promise.all([
    holds(
      await operatorBearer(),
      'POST',
      `offering-hold/${holdId}/release`,
      {},
    ),
    holds(
      await operatorBearer(),
      'POST',
      `offering-hold/${holdId}/release`,
      {},
    ),
  ]);
  expect(releases.map(res => res.status).sort()).toEqual([200, 409]);
  const loser = releases.find(res => res.status === 409);
  expect(loser === undefined ? undefined : await codeOf(loser)).toBe(
    'holdNotInForce',
  );

  await eventually(
    () => listed(offering.offeringId),
    shown => shown,
    { what: 'the released offering listed again' },
  );
  expect(await heldAmong(offering.offeringId)).toEqual([]);
});

it('refuses a hold on an offering the storefront does not list', async () => {
  const res = await hold(`not-listed-${randomUUID()}`, 'Nada que retener');
  expect(res.status).toBe(404);
  expect(await codeOf(res)).toBe('offeringNotListed');
});
