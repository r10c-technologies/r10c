import { defineServiceE2e } from '@entifix/testing-e2e/service';
import { MODULES } from '@r10c/business-ts-authz-grants';

import { startMockService } from '../support/mock-service';
import { signIn } from '../support/sign-in';

/**
 * The modules an organization is provisioned for, read live for its Módulos
 * screen by an admin of the organization the session acts for, and by nobody
 * else (ADR 0096).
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

describe('the organization’s modules', () => {
  it('is refused to a user without the grant', async () => {
    const res = await service.client.get(
      '/api/entitlement',
      await asUser('grace@example.com'),
    );

    expect(res.status).toBe(403);
  });

  it('reads an admin every module the organization was seeded with', async () => {
    const res = await service.client.get(
      '/api/entitlement',
      await asUser('alan@example.com'),
    );

    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      organizationId: ORG,
      domains: MODULES.map(module => module.domain),
    });
  });
});
