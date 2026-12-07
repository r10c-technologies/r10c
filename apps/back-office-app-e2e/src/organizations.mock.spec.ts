import { seedSession } from '@entifix/testing-e2e/playwright';

import { expect, organizationCalls, record, test } from './support/fixtures';

/**
 * The operator's Organizaciones (ADR 0097): every shop, opening one, and the
 * lifecycle verbs on its record. Mock-only for what the browser sends and
 * renders; the unit and its refusals are `auth-service-e2e`'s.
 */
test.beforeEach(async ({ context }) => {
  organizationCalls.length = 0;
  await seedSession(context, {
    roles: ['super-admin'],
    activeOrganizationId: null,
    partyRole: 'operator',
    entitlements: [],
  });
});

test('lists every shop for the operator, under Definiciones', async ({
  page,
}) => {
  await page.goto('/es/organizations');

  await expect(record(page, 'Tienda Pausada').first()).toBeVisible();
  await expect(record(page, 'Tienda Nueva').first()).toBeVisible();
  await expect(
    page
      .getByRole('navigation')
      .getByRole('link', { name: 'Organizaciones' })
      .first(),
  ).toBeVisible();
});

test('opens a shop from its own page, and lands on its record', async ({
  page,
}) => {
  await page.goto('/es/organizations');
  await page.getByTestId('organization-onboard').click();
  await expect(page).toHaveURL(/\/organizations\/new$/);

  // Retried until the form hydrates: the slug's placeholder follows the name
  // only once it has. Cleared first, because a name typed before hydration is
  // already in the field, and React hears no change in typing it again.
  await expect(async () => {
    const name = page.getByLabel('Nombre de la tienda');
    await name.fill('');
    await name.fill('Tienda Nueva');
    await expect(page.getByLabel('Identificador')).toHaveAttribute(
      'placeholder',
      'tienda-nueva',
      { timeout: 1_000 },
    );
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('module-stock-management').click();
  await page.getByLabel('Correo').fill('nueva@example.com');
  await page.getByLabel('Nombre del administrador').fill('Ana Nueva');
  await page.getByRole('button', { name: 'Abrir tienda' }).click();

  await expect(page).toHaveURL(/\/organizations\/org-new$/);
  expect(organizationCalls[0]).toEqual({
    path: 'onboard',
    body: {
      name: 'Tienda Nueva',
      // Derived from the name while nobody typed one.
      slug: 'tienda-nueva',
      domains: ['stock-management'],
      adminEmail: 'nueva@example.com',
      adminDisplayName: 'Ana Nueva',
    },
  });
  // Just opened: no fiscal identity yet, so not on the storefront.
  await expect(page.getByTestId('readiness-fiscal')).toHaveAttribute(
    'data-done',
    'false',
  );
});

test('shows a selling shop ready, terms on file', async ({ page }) => {
  await page.goto('/es/organizations/e2e-organization');

  await expect(page.getByTestId('readiness-fiscal')).toHaveAttribute(
    'data-done',
    'true',
  );
  await expect(page.getByTestId('readiness-agreement')).toHaveAttribute(
    'data-done',
    'true',
  );
});

test('suspends an active shop with a reason', async ({ page }) => {
  await page.goto('/es/organizations/org-new');

  await page.getByRole('button', { name: 'Suspender' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Motivo').fill('Pago pendiente');
  await dialog.getByRole('button', { name: 'Suspender' }).click();

  await expect
    .poll(() => organizationCalls)
    .toContainEqual({
      path: 'org-new/suspend',
      body: { reason: 'Pago pendiente' },
    });
});
