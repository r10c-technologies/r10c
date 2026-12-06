import { MODULES } from '@r10c/business-ts-authz-grants';

import { FLEET, HARDWARE, vendorBearer } from '../support/lab';

/**
 * A shop's modules on the real fleet
 * ([ADR 0096](../../../../docs/adr/0096-a-shop-sees-its-modules.md)): the
 * hardware store's admin reads what the organization is provisioned for from
 * auth-service's store, every seeded module is there, and each one's
 * deployment answers the readiness probe the Módulos screen makes.
 */
const ORIGINS: Readonly<Record<string, string>> = {
  'marketplace-admin-service': FLEET.marketplaceAdmin,
  'stock-service': FLEET.stock,
  'order-service': FLEET.order,
  'sales-service': FLEET.sales,
  'fulfilment-service': FLEET.fulfilment,
  'settlement-service': FLEET.settlement,
};

it('reads the shop its modules from the store, scoped to its own organization', async () => {
  const res = await fetch(`${FLEET.auth}/api/entitlement`, {
    headers: { authorization: await vendorBearer(HARDWARE.organizationId) },
  });

  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    organizationId: string;
    domains: string[];
  };
  expect(body.organizationId).toBe(HARDWARE.organizationId);
  expect([...body.domains].sort()).toEqual(
    MODULES.map(module => module.domain).sort(),
  );
});

it('finds every module’s deployment answering its readiness probe', async () => {
  const answers = await Promise.all(
    MODULES.map(async ({ deployment }) => {
      const origin = ORIGINS[deployment];
      const res =
        origin === undefined
          ? undefined
          : await fetch(`${origin}/api/health/ready`).catch(() => undefined);
      return [deployment, res?.ok === true] as const;
    }),
  );

  expect(answers.filter(([, ready]) => !ready)).toEqual([]);
});
