import { expect, test } from './support/fixtures';

/**
 * Módulos (ADR 0096): what the organization is provisioned for, read live from
 * auth-service, and whether each module's service is answering — probed by the
 * back office's server, so a module that is down says so rather than taking
 * the page with it.
 */
test('lists every module, says which are working, down or not subscribed', async ({
  page,
}) => {
  await page.goto('/es/account/modules');

  await expect(
    page.getByRole('heading', { name: 'Módulos', level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId('module-stock-management')).toContainText(
    'Funcionando',
  );
  await expect(page.getByTestId('module-order-management')).toContainText(
    'No responde',
  );
  for (const domain of [
    'product-configuration-management',
    'sales-management',
    'shipping-order-management',
    'settlement-management',
  ])
    await expect(page.getByTestId(`module-${domain}`)).toContainText(
      'No contratado',
    );
});

test('is reached from the sidebar’s Consultas section', async ({ page }) => {
  await page.goto('/es');

  await page.getByRole('link', { name: 'Módulos' }).first().click();

  await expect(page).toHaveURL(/\/es\/account\/modules$/);
});
