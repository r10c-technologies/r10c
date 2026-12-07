import { defineServiceE2e } from '@entifix/testing-e2e/service';

import { startMockService } from '../support/mock-service';
import { signIn } from '../support/sign-in';

/**
 * An operator opens a shop, and suspends and reinstates one (ADR 0097): one
 * unit for the organization, its modules and its first admin, then the
 * invitation; a suspended shop's members cannot sign in.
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

/** A slug no other run took: the live lab keeps what a run opens. */
const slug = `e2e-shop-${Date.now().toString(36)}`;

const ONBOARDING = {
  name: 'E2E Shop',
  slug,
  domains: ['stock-management'],
  adminEmail: `${slug}@example.com`,
  adminDisplayName: 'E2E Shop Admin',
};

describe('onboarding a shop', () => {
  it('is refused to anyone but an operator', async () => {
    const res = await service.client.post(
      '/api/organization/onboard',
      ONBOARDING,
      await asUser('alan@example.com'),
    );

    expect(res.status).toBe(403);
  });

  it('opens the shop with its first admin, and refuses its slug twice', async () => {
    const operator = await asUser('ada@example.com');

    const opened = await service.client.post(
      '/api/organization/onboard',
      ONBOARDING,
      operator,
    );
    expect(opened.status).toBe(200);
    expect(opened.data).toMatchObject({
      organizationId: expect.any(String),
      adminUserId: expect.any(String),
    });

    const again = await service.client.post(
      '/api/organization/onboard',
      { ...ONBOARDING, adminEmail: `other-${slug}@example.com` },
      operator,
    );
    expect(again.status).toBe(409);
    expect(again.data).toMatchObject({ code: 'slugTaken' });

    const modules = await service.client.get(
      `/api/organization/${opened.data.organizationId as string}/entitlement`,
      operator,
    );
    expect(modules.status).toBe(200);
    expect(modules.data).toMatchObject({ domains: ['stock-management'] });
  });

  it('refuses a module nobody sells', async () => {
    const res = await service.client.post(
      '/api/organization/onboard',
      { ...ONBOARDING, slug: `${slug}-x`, domains: ['time-travel'] },
      await asUser('ada@example.com'),
    );

    expect(res.status).toBe(400);
    expect(res.data).toMatchObject({ code: 'unknownModule' });
  });
});

describe('suspending a shop', () => {
  it('keeps its members out until it is reinstated', async () => {
    const operator = await asUser('ada@example.com');
    const ORG = 'e2e-organization';

    const suspended = await service.client.post(
      `/api/organization/${ORG}/suspend`,
      { reason: 'e2e' },
      operator,
    );
    expect(suspended.status).toBe(200);

    const refused = await signIn(service, 'alan@example.com');
    expect(refused.status).toBe(403);
    expect(refused.data).toMatchObject({ code: 'organizationSuspended' });

    const twice = await service.client.post(
      `/api/organization/${ORG}/suspend`,
      { reason: 'e2e' },
      operator,
    );
    expect(twice.status).toBe(409);

    const reinstated = await service.client.post(
      `/api/organization/${ORG}/reinstate`,
      {},
      operator,
    );
    expect(reinstated.status).toBe(200);
    expect((await signIn(service, 'alan@example.com')).status).toBe(200);
  });
});
