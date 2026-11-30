import { expect, type Page, test } from '@playwright/test';

/**
 * What is bought together (ADR 0087), on the product page and in the cart.
 * The mock answers the desk lamp's learned companions and the cable's
 * authored one; another seller's id comes back too, and never shows.
 */

const LAMP = '/es/p/offering-aurora-desk-lamp';
const CABLE = '/es/p/offering-coax-cable';

const together = (page: Page) =>
  page.getByRole('region', { name: 'Se compra junto con' });

const journeys = () => {
  test('shows what orders taught beside a product, of its own seller only', async ({
    page,
  }) => {
    await page.goto(LAMP);
    const strip = together(page);

    await expect(strip.getByRole('article').getByRole('heading')).toHaveText([
      'Terra Ceramic Mug',
      'Aurora Wall Sconce',
    ]);
    // The related strip does not repeat a card the strip above shows.
    await expect(
      page
        .getByRole('region', { name: 'También te puede interesar' })
        .getByText('Terra Ceramic Mug'),
    ).toHaveCount(0);
  });

  test('shows the seller’s own suggestion first', async ({ page }) => {
    await page.goto(CABLE);

    await expect(
      together(page).getByRole('article').getByRole('heading').first(),
    ).toHaveText('Lino Napkin Set');
  });

  test('adds the product and what goes with it in one submit', async ({
    page,
  }) => {
    await page.goto(LAMP);
    await together(page)
      .getByRole('button', { name: 'Añadir los 3 al carrito' })
      .click();

    await page.waitForURL(/\/es\/cart\?addedMany=3/);
    await expect(page.getByTestId('cart-added')).toHaveText(
      'Se añadieron 3 productos al carrito.',
    );
    await expect(
      page.getByRole('button', { name: /^Quitar .* del carrito$/ }),
    ).toHaveCount(3);
  });

  test('completes an order with what goes with the cart, nothing it holds', async ({
    page,
  }) => {
    await page.goto('/es/p/offering-terra-ceramic-mug');
    await page
      .getByRole('form', { name: 'Comprar' })
      .getByRole('button', { name: 'Añadir al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart/);

    const complete = page.getByRole('region', { name: 'Completa tu compra' });
    await expect(complete.getByRole('article').getByRole('heading')).toHaveText(
      ['Terra Dinner Plate'],
    );
    await complete
      .getByRole('button', { name: 'Añadir Terra Dinner Plate al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart\?added=offering-terra-dinner-plate/);
    await expect(complete).toBeHidden();
  });
};

test.describe('with script', () => {
  journeys();
});

test.describe('with no script', () => {
  test.use({ javaScriptEnabled: false });
  journeys();
});
