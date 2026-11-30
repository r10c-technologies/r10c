import { baseTest as test, expect } from '@entifix/testing-e2e/playwright';

/**
 * What a product has, and filtering by it (ADR 0014): the coax cable states
 * a material and a gauge its dictionary terms hold, and a yes/no of its
 * seller's own. The table labels a term-backed one in the shopper's
 * language; only those are facets.
 */
const CABLE = '/es/p/offering-coax-cable';

test('the product page shows what it has, a number with its unit and a yes/no in words', async ({
  page,
}) => {
  await page.goto(CABLE);
  const table = page.getByTestId('product-characteristics');
  await expect(table).toContainText('Material');
  await expect(table).toContainText('Cobre');
  await expect(table).toContainText('1,5 mm');
  await expect(table).toContainText('Blindado');
  await expect(table).toContainText('Sí');
});

test('a term filters the listing, its count beside each value, as a link', async ({
  page,
}) => {
  await page.goto('/es/search');
  const facet = (name: string) =>
    page
      .getByRole('complementary', { name: /Filtrar|Filter/ })
      .getByRole('region', { name });
  const copper = facet('Material').getByRole('link', { name: /Cobre/ });
  await expect(copper).toContainText('1');
  await copper.click();

  await expect(page).toHaveURL(/ch=material%3ACobre/);
  await expect(page.getByText('Coax Cable').first()).toBeVisible();
  await expect(page.getByText('Lino Napkin Set')).toHaveCount(0);
  // The seller's own characteristic is no facet.
  await expect(facet('Blindado')).toHaveCount(0);
});

test.describe('without script', () => {
  test.use({ javaScriptEnabled: false });

  test('the facet is a link that filters on the server', async ({ page }) => {
    await page.goto('/es/search');
    await page
      .getByRole('complementary', { name: /Filtrar|Filter/ })
      .getByRole('region', { name: 'Grosor' })
      .getByRole('link', { name: /1,5 mm/ })
      .click();
    await expect(page).toHaveURL(/ch=thickness%3A1\.5/);
    await expect(page.getByText('Coax Cable').first()).toBeVisible();
  });
});
