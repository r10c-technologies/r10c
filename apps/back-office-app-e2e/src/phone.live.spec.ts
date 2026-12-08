import {
  baseTest as test,
  expect,
  seedSession,
} from '@entifix/testing-e2e/playwright';

/**
 * The back office on a phone, as a shop admin who belongs to two shops — the
 * header then carries the organization switcher, whose full sentence with a
 * real shop's name pushed every page sideways at 390px (MVP pre-flight,
 * #697). The mock fleet's single short-named shop never showed it. A section's
 * crumb is followed too: every crumb is a link, and `/settlement` was a 404.
 */
const SHOP_ADMIN = 'alan@example.com';

const PAGES = [
  '/es/home',
  '/es/catalog/product',
  '/es/settlement/agreement',
  '/es/sales/customer',
  '/es/team',
  '/es/account',
];

test.use({ viewport: { width: 390, height: 844 } });

test('no page scrolls sideways on a phone', async ({ context, page }) => {
  await seedSession(context, { identifier: SHOP_ADMIN });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
      timeout: 20_000,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
      path,
    ).toBeLessThanOrEqual(0);
  }
});

test('a section’s crumb lands on its first screen', async ({
  context,
  page,
}) => {
  await seedSession(context, { identifier: SHOP_ADMIN });
  await page.goto('/es/settlement/agreement');
  await page
    .getByRole('navigation', { name: 'Ruta de navegación' })
    .getByRole('link', { name: 'Liquidaciones' })
    .click();
  await expect(page).toHaveURL(/\/es\/settlement\/[a-z-]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
