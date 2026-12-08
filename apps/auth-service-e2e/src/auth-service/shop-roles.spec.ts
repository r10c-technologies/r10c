import { defineServiceE2e } from '@entifix/testing-e2e/service';
import { fleetToken, shopRoleId } from '@r10c/utils-ts-fleet';

import { startMockService } from '../support/mock-service';
import { signIn } from '../support/sign-in';

/**
 * A shop staffs itself (ADR 0098): its admin says what each of its roles
 * grants and who holds them, and a member of staff may do exactly what their
 * roles grant — resolved per request, so an edit takes effect on the next one.
 */
const service = defineServiceE2e({
  liveUrlEnvVar: 'AUTH_SERVICE_URL',
  startMock: startMockService,
});

const asUser = async (email: string) => {
  const res = await signIn(service, email);
  if (res.status !== 200) throw new Error(`could not sign in as ${email}`);
  return { headers: { Authorization: `Bearer ${res.data.accessToken}` } };
};

const ORG = 'e2e-organization';
const CASHIER = shopRoleId(ORG, 'cashier');
const WAREHOUSE = shopRoleId(ORG, 'warehouse');
const MARY = 'mary@example.com';

const permissionsOf = async (email: string): Promise<string[]> => {
  const res = await service.client.get(
    '/api/auth/permissions',
    await asUser(email),
  );
  expect(res.status).toBe(200);
  return (res.data as { permissions: string[] }).permissions;
};

describe('a shop’s roles', () => {
  it('lists the shop’s roles to its admin, and to nobody on the staff rung', async () => {
    const listed = await service.client.get(
      '/api/role',
      await asUser('alan@example.com'),
    );
    expect(listed.status).toBe(200);
    expect(
      (listed.data as { data: { items: { id: string }[] } }).data.items.map(
        role => role.id,
      ),
    ).toEqual(expect.arrayContaining([CASHIER, WAREHOUSE]));

    const refused = await service.client.get('/api/role', await asUser(MARY));
    expect(refused.status).toBe(403);
  });

  it('gives a member of staff what their role grants, and nothing it does not', async () => {
    const held = await permissionsOf(MARY);

    expect(held).toContain('sales-management:sales-channel:sell');
    expect(held).not.toContain(
      'product-configuration-management:product-offering-price:write',
    );
  });

  it('refuses a role a permission no shop’s role may grant', async () => {
    const res = await service.client.post(
      `/api/role/${CASHIER}/set-permissions`,
      { permissions: ['party-management:organization:onboard'] },
      await asUser('alan@example.com'),
    );

    expect(res.status).toBe(400);
    expect(res.data).toMatchObject({ code: 'roleGrantsUngrantable' });
  });

  it('refuses to delete a role somebody holds', async () => {
    const res = await service.client.delete(
      `/api/role/${CASHIER}`,
      await asUser('alan@example.com'),
    );

    expect(res.status).toBe(409);
    expect(res.data).toMatchObject({ code: 'roleInUse' });
  });

  it('takes an edit to a role on the holder’s next request', async () => {
    const admin = await asUser('alan@example.com');
    const added = 'stock-management:stock-movement:read';
    expect(await permissionsOf(MARY)).not.toContain(added);

    const role = await service.client.get(`/api/role/${CASHIER}`, admin);
    const current = (role.data as { data: { permissions: string[] } }).data
      .permissions;
    const set = await service.client.post(
      `/api/role/${CASHIER}/set-permissions`,
      { permissions: [...current, added] },
      admin,
    );
    expect(set.status).toBe(200);
    expect(await permissionsOf(MARY)).toContain(added);

    // Put back, so the other journeys read the seeded role.
    await service.client.post(
      `/api/role/${CASHIER}/set-permissions`,
      { permissions: current },
      admin,
    );
  });

  it('serves a member’s grants to the fleet, and to nobody without its token', async () => {
    const path = `/api/member-grants?organizationId=${ORG}&partyId=party-user-8`;

    const refused = await service.client.get(path);
    expect(refused.status).toBe(401);

    const served = await service.client.get(path, {
      headers: { [fleetToken.header]: fleetToken.token() },
    });
    expect(served.status).toBe(200);
    expect((served.data as { permissions: string[] }).permissions).toContain(
      'sales-management:sales-channel:sell',
    );
  });

  it('lets the admin change which roles a member of staff holds', async () => {
    const admin = await asUser('alan@example.com');
    const assign = (roleIds: string[]) =>
      service.client.post(
        '/api/membership/membership-user-8/assign-roles',
        { roleIds },
        admin,
      );

    expect((await assign([WAREHOUSE])).status).toBe(200);
    const held = await permissionsOf(MARY);
    expect(held).toContain('shipping-order-management:shipping-order:dispatch');
    expect(held).not.toContain('sales-management:sales-channel:sell');

    expect((await assign([CASHIER])).status).toBe(200);
  });

  it('invites a member of staff holding the shop’s roles, and refuses an account on another rung', async () => {
    const admin = await asUser('alan@example.com');
    const invite = (email: string) =>
      service.client.post(
        `/api/organization/${ORG}/invite-staff`,
        { email, displayName: 'Dorothy Vaughan', roleIds: [WAREHOUSE] },
        admin,
      );

    const invited = await invite('dorothy@example.com');
    expect(invited.status).toBe(200);
    expect(invited.data).toMatchObject({ membership: 'added' });
    // The roles are the membership's, written by the invitation itself.
    const membership = await service.client.get(
      `/api/membership/${String(invited.data.membershipId)}`,
      admin,
    );
    expect(membership.status).toBe(200);
    expect(JSON.stringify(membership.data)).toContain(WAREHOUSE);

    // Grace already holds the `user` rung; staffing her would demote her.
    const refused = await invite('grace@example.com');
    expect(refused.status).toBe(409);
    expect(refused.data).toMatchObject({ code: 'inviteeHoldsAnotherRole' });

    const unknown = await service.client.post(
      `/api/organization/${ORG}/invite-staff`,
      { email: 'x@example.com', displayName: 'X', roleIds: ['role-elsewhere'] },
      admin,
    );
    expect(unknown.status).toBe(400);
    expect(unknown.data).toMatchObject({ code: 'unknownRole' });
  });
});
