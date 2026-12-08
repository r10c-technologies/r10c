import { randomUUID } from 'node:crypto';

import {
  SEEDED_STAFF,
  type SeededShopRole,
  shopRoleId,
} from '@r10c/utils-ts-fleet';

import {
  eventually,
  FLEET,
  HARDWARE,
  tokenFor,
  vendorBearer,
} from '../support/lab';

/**
 * A shop's roles on the real fleet
 * ([ADR 0098](../../../../docs/adr/0098-a-shop-staffs-itself-and-grants-are-resolved-per-request.md)):
 * a member of staff's grants are resolved per request from auth-service, so a
 * role assigned in one service is honoured by another within the grants
 * cache's TTL and withdrawn the same way, and a burst of edits past the
 * ceiling grants nothing at all.
 */
const role = (key: SeededShopRole) => shopRoleId(HARDWARE.organizationId, key);
const MEMBERSHIP = `membership-${SEEDED_STAFF.userId}`;

const staffBearer = async () =>
  `Bearer ${await tokenFor({
    userId: SEEDED_STAFF.userId,
    roles: ['staff'],
    organizationId: HARDWARE.organizationId,
    partyId: SEEDED_STAFF.partyId,
    partyRole: 'vendor',
  })}`;

const asAdmin = async (path: string, body: unknown) =>
  fetch(`${FLEET.auth}/api/${path}`, {
    method: 'POST',
    headers: {
      authorization: await vendorBearer(HARDWARE.organizationId),
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    body: JSON.stringify(body),
  });

/** What stock-service answers Mary for a read Bodega grants and Cajero does not. */
const movementsAnswer = async () =>
  (
    await fetch(`${FLEET.stock}/api/stock-movement`, {
      headers: { authorization: await staffBearer() },
    })
  ).status;

const permissionsOfStaff = async () => {
  const res = await fetch(`${FLEET.auth}/api/auth/permissions`, {
    headers: { authorization: await staffBearer() },
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { permissions: string[] }).permissions;
};

afterAll(async () => {
  // The seed's own state, whatever the spec left behind.
  await asAdmin(`membership/${MEMBERSHIP}/assign-roles`, {
    roleIds: [role(SEEDED_STAFF.role)],
  });
});

it('honours a role assigned in auth-service at stock-service, and withdraws it', async () => {
  expect(await movementsAnswer()).toBe(403);

  const assigned = await asAdmin(`membership/${MEMBERSHIP}/assign-roles`, {
    roleIds: [role('cashier'), role('warehouse')],
  });
  expect(assigned.status).toBe(200);
  await eventually(movementsAnswer, status => status === 200, {
    what: 'Bodega honoured at stock-service',
  });

  const withdrawn = await asAdmin(`membership/${MEMBERSHIP}/assign-roles`, {
    roleIds: [role('cashier')],
  });
  expect(withdrawn.status).toBe(200);
  await eventually(movementsAnswer, status => status === 403, {
    what: 'Bodega withdrawn at stock-service',
  });
});

it('grants nothing past the ceiling, however many edits race', async () => {
  const before = await permissionsOfStaff();
  const answers = await Promise.all(
    Array.from({ length: 8 }, () =>
      asAdmin(`role/${role('cashier')}/set-permissions`, {
        permissions: [
          ...before,
          // Administration of a shop's access: never a role's to grant.
          'access-management:role:write',
        ],
      }),
    ),
  );
  const codes = await Promise.all(
    answers.map(async res => [
      res.status,
      ((await res.json()) as { code?: string }).code,
    ]),
  );
  expect(new Set(codes.map(([status, code]) => `${status} ${code}`))).toEqual(
    new Set(['400 roleGrantsUngrantable']),
  );
  expect(await permissionsOfStaff()).not.toContain(
    'access-management:role:write',
  );
});
