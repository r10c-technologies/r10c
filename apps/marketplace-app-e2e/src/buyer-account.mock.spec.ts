import type { Page } from '@playwright/test';

import { expectAccessible, PALETTES, usePalette } from './a11y';
import { fillDelivery } from './support/delivery';
import { expect, scriptStream, test } from './support/stream-fixture';

/**
 * A signed-in storefront buyer (ADR 0093) and a buyer's ratings (ADR 0094).
 *
 * Signing in is Zitadel's hosted login and the live journey's to drive; here
 * the session is seeded as the access cookie, and sales-service — stubbed in
 * the Next process (`support/server-mocks.mjs`) — answers that one token with
 * the buyer's account at one vendor, and any other with `403`, as it answers a
 * back-office session.
 */
const BUYER_TOKEN = 'e2e-buyer-token';

const signIn = async (page: Page) => {
  await page
    .context()
    .addCookies([
      { name: 'entifix_at', value: BUYER_TOKEN, url: 'http://localhost:3000' },
    ]);
};

/** Buy the desk lamp on account, signed in; the flow id answered. */
const checkoutOnAccount = async (
  page: Page,
  network: Parameters<typeof scriptStream>[0],
) => {
  const script = scriptStream(network);
  await signIn(page);
  await page.goto('/es/p/offering-aurora-desk-lamp');
  await page
    .getByRole('form', { name: 'Comprar' })
    .getByRole('button', { name: 'Añadir al carrito' })
    .click();
  await page.waitForURL(/\/es\/cart(\?|$)/);
  await page.getByTestId('review').filter({ visible: true }).click();
  await page.waitForURL(/\/es\/cart\/review/);
  await fillDelivery(page, { 'demo-organization': 'account' });
  await page.getByTestId('checkout').filter({ visible: true }).click();
  await page.waitForURL(/\/es\/order\/status\/e2e-flow-/);
  script.outcome = 'flow.completed';
  return /\/order\/status\/([^/?#]+)/.exec(page.url())?.[1] ?? '';
};

test.describe('Mi cuenta (ADR 0093 §5)', () => {
  test('offers a signed-out visitor the shop’s sign-in, returning to Mi cuenta', async ({
    page,
  }) => {
    await page.goto('/es/account');

    const signInLink = page.getByTestId('account-sign-in');
    await expect(signInLink).toHaveAttribute(
      'href',
      /\/api\/auth\/oidc\/start\?redirect=/,
    );
    await expect(page.getByTestId('account-credit')).toHaveCount(0);
  });

  test('shows a signed-in buyer their credit at each vendor, and their statement', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/es/account');

    const vendor = page.getByTestId('account-vendor-demo-organization');
    await expect(vendor).toContainText('Demo Vendor');
    await expect(vendor).toContainText(/Q\s?880\.00/);

    await vendor.getByRole('link').first().click();
    await page.waitForURL(/\/es\/account\/credit\/demo-organization/);
    await expect(page.getByTestId('statement-summary')).toContainText(
      /Q\s?120\.00/,
    );
    await expect(page.getByTestId('statement-unlink')).toBeVisible();
  });

  // Mi cuenta and a vendor's statement are a signed-in buyer's own screens,
  // so the storefront's walk, signed out, never reaches them (ADR 0075).
  for (const palette of PALETTES)
    test(`Mi cuenta and a statement meet the gate in ${palette}`, async ({
      page,
    }) => {
      await usePalette(page, palette);
      await signIn(page);
      await page.goto('/es/account');
      await expect(
        page.getByTestId('account-vendor-demo-organization'),
      ).toBeVisible();
      await expectAccessible(page, `account:${palette}`);

      await page.goto('/es/account/credit/demo-organization');
      await expect(page.getByTestId('statement-summary')).toBeVisible();
      await expectAccessible(page, `account-statement:${palette}`);
    });

  test('opens one of the buyer’s receipts in place, and says when one has closed (#826)', async ({
    page,
    network,
  }) => {
    test.setTimeout(120_000);
    const flowId = await checkoutOnAccount(page, network);
    await expect(page.getByTestId('order-id')).toBeVisible();

    await page.goto('/es/account');
    await page
      .getByTestId(`account-order-${flowId}`)
      .getByRole('button', { name: 'Ver comprobante' })
      .click();
    await page.waitForURL(new RegExp(`/es/order/status/${flowId}`));
    await expect(page.getByTestId('order-id')).toBeVisible();

    await page.goto('/es/account');
    await page
      .getByTestId('account-order-e2e-receipt-closed')
      .getByRole('button', { name: 'Ver comprobante' })
      .click();
    await page.waitForURL(/\/es\/account\?receipt=closed/);
    await expect(page.getByTestId('account-receipt-refused')).toContainText(
      'ya no se puede abrir',
    );
  });

  test('a session sales-service does not answer is a signed-out visitor', async ({
    page,
  }) => {
    await page.context().addCookies([
      {
        name: 'entifix_at',
        value: 'an-office-session',
        url: 'http://localhost:3000',
      },
    ]);
    await page.goto('/es/account');

    await expect(page.getByTestId('account-sign-in')).toBeVisible();
  });
});

test.describe('buying on a vendor’s account (ADR 0093 §4)', () => {
  test('offers the account tender only to a linked buyer, with their credit, and forwards their session', async ({
    page,
    network,
  }) => {
    const script = scriptStream(network);
    await signIn(page);
    await page.goto('/es/p/offering-aurora-desk-lamp');
    await page
      .getByRole('form', { name: 'Comprar' })
      .getByRole('button', { name: 'Añadir al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart(\?|$)/);
    await page.getByTestId('review').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/cart\/review/);

    await expect(
      page.getByTestId('review-credit-demo-organization'),
    ).toContainText(/Q\s?880\.00/);
    await expect(
      page
        .getByTestId('payment-demo-organization')
        .getByRole('radio', { name: 'Al crédito' }),
    ).toBeVisible();

    await fillDelivery(page, { 'demo-organization': 'account' });
    await page.getByTestId('checkout').filter({ visible: true }).click();
    // The stub refuses an account part whose start carries no buyer token,
    // so reaching the status page is the proof it was forwarded.
    await page.waitForURL(/\/es\/order\/status\/e2e-flow-/);
    script.outcome = 'flow.completed';
    await expect(
      page
        .getByTestId('vendor-order-demo-organization')
        .getByTestId('vendor-order-method'),
    ).toHaveText('Al crédito');
  });

  test('offers no account tender to a visitor who is not signed in', async ({
    page,
  }) => {
    await page.goto('/es/p/offering-aurora-desk-lamp');
    await page
      .getByRole('form', { name: 'Comprar' })
      .getByRole('button', { name: 'Añadir al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart(\?|$)/);
    await page.getByTestId('review').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/cart\/review/);

    await expect(
      page
        .getByTestId('payment-demo-organization')
        .getByRole('radio', { name: 'Al crédito' }),
    ).toHaveCount(0);
    await expect(
      page.getByTestId('review-credit-demo-organization'),
    ).toHaveCount(0);
  });
});

test.describe('ratings (ADR 0094)', () => {
  test('shows an offering’s average and count, on its page and its card', async ({
    page,
  }) => {
    await page.goto('/es/p/offering-aurora-desk-lamp');
    const line = page.getByTestId('product-rating');
    await expect(line).toContainText('4,5');
    await expect(line).toContainText('12 valoraciones');
    // The glyph is painted, never read: the spoken phrase is whole.
    await expect(line.locator('.sr-only')).toHaveText(
      '4,5 de 5 estrellas, 12 valoraciones',
    );

    // A product rated too few times shows no line at all.
    await page.goto('/es/p/offering-lona-tote');
    await expect(page.getByTestId('product-rating')).toHaveCount(0);

    await page.goto('/es');
    await expect(page.getByTestId('card-rating').first()).toBeVisible();
  });

  test('rates the lines of a delivered order from its receipt', async ({
    page,
    network,
  }) => {
    const script = scriptStream(network);
    await page.goto('/es/p/offering-lona-tote');
    await page
      .getByRole('form', { name: 'Comprar' })
      .getByRole('button', { name: 'Añadir al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart(\?|$)/);
    await page.getByTestId('review').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/cart\/review/);
    await fillDelivery(page);
    await page.getByTestId('checkout').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/order\/status\/e2e-flow-/);
    script.outcome = 'flow.completed';

    const panel = page.getByTestId('rating-demo-organization');
    await panel.getByText('Valorar los productos').click();
    await panel
      .getByRole('group', { name: 'Lona Tote' })
      .getByRole('radio', { name: '4 de 5 estrellas' })
      .check();
    await panel.getByRole('button', { name: 'Enviar valoración' }).click();

    await page.waitForURL(/rating=rated/);
    await expect(page.getByTestId('rating-done')).toBeVisible();
  });

  test('says so when the form is sent with no star chosen', async ({
    page,
    network,
  }) => {
    const script = scriptStream(network);
    await page.goto('/es/p/offering-lona-tote');
    await page
      .getByRole('form', { name: 'Comprar' })
      .getByRole('button', { name: 'Añadir al carrito' })
      .click();
    await page.waitForURL(/\/es\/cart(\?|$)/);
    await page.getByTestId('review').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/cart\/review/);
    await fillDelivery(page);
    await page.getByTestId('checkout').filter({ visible: true }).click();
    await page.waitForURL(/\/es\/order\/status\/e2e-flow-/);
    script.outcome = 'flow.completed';

    const panel = page.getByTestId('rating-demo-organization');
    await panel.getByText('Valorar los productos').click();
    await panel.getByRole('button', { name: 'Enviar valoración' }).click();

    await page.waitForURL(/rating=empty/);
    await expect(page.getByTestId('rating-refused')).toHaveText(
      'Elige al menos una valoración antes de enviar.',
    );
  });
});
