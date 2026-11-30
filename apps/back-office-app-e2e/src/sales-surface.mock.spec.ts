import {
  expect,
  ringUps,
  salesChannelBackend,
  test,
  TILL_FLOW_ID,
  TILL_ORDER_NUMBER,
} from './support/fixtures';
import { scriptStream } from './support/flow-stream';
import { salesChannelSeed } from './support/sales-seed';

/**
 * The selling surface: the channels a vendor authors, and the till they sell at.
 *
 * Mock-only, and for the shape of what is asserted rather than the data: these
 * journeys are about which tier each screen lands in and which affordances the
 * browser renders, and the served descriptor that decides the second is stubbed
 * verbatim in `fixtures.ts`. The service's half is `sales-service-e2e`, and the
 * sale itself is a live journey — a saga dispatched at a stubbed coordinator
 * would assert that a request can be composed and nothing about whether a sale
 * happened. What this file asserts of the till is which endpoint it reaches.
 */

test.beforeEach(() => {
  // One journey below sells as a vendor with a single channel; every other
  // starts from the two the seed declares.
  salesChannelBackend.seed(salesChannelSeed);
});

test('files the channels under Definiciones and the till under Asistentes', async ({
  page,
}) => {
  await page.goto('/sales/sales-channel');

  // The tier is the sidebar's top level and comes from each section's own
  // `type`. A channel is defined and then referenced by every order placed
  // through it; selling is a guided act that ends (ADR 0033).
  await expect(
    page
      .getByRole('group', { name: 'Definiciones' })
      .getByRole('link', { name: 'Canales de venta', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('group', { name: 'Asistentes' })
      .getByRole('link', { name: 'Vender en mostrador', exact: true }),
  ).toBeVisible();
});

test('lists the channels the vendor has, by name', async ({ page }) => {
  await page.goto('/sales/sales-channel');

  // Named rows rather than "a row exists": an assertion that some channel is
  // listed passes against a store the seed never touched.
  await expect(
    page.getByRole('cell', { name: 'Mostrador principal', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'Marketplace', exact: true }),
  ).toBeVisible();
});

test('offers Save on a channel, because a vendor authors it', async ({
  page,
}) => {
  // The mirror of the stock surface's read-only assertion, and it comes from
  // the same mechanism: the served descriptor reports `write`, so the generated
  // form offers Save. No client-side flag decides it either way (ADR 0026).
  await page.goto('/sales/sales-channel/sales-channel-counter');

  await expect(page.getByLabel('Nombre')).toHaveValue('Mostrador principal');
  await expect(page.getByRole('button', { name: 'Guardar' })).toBeVisible();
});

test('never offers the storefront channel, so the seed’s one counter is chosen', async ({
  page,
}) => {
  await page.goto('/sales/counter-sale');

  // The storefront's sales are its buyers' own checkouts, paid to the
  // platform; sales-service refuses one rung up through it (#784). With the
  // counter the only channel left, the till opens on the lines.
  await expect(page.getByRole('combobox', { name: 'Producto' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Canal' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Marketplace' })).toHaveCount(0);
});

test('a vendor with one channel sells without touching a channel control', async ({
  page,
  network,
}) => {
  salesChannelBackend.seed(
    salesChannelSeed.filter(channel => channel.id === 'sales-channel-counter'),
  );
  const checkout = scriptStream(network, TILL_FLOW_ID);
  await page.goto('/sales/counter-sale');

  // The till opens on the lines: the one answer the channel step could take is
  // already given.
  await page
    .getByRole('combobox', { name: 'Producto' })
    .selectOption('product-offering-1');
  await expect(page.getByRole('radiogroup', { name: 'Canal' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();

  // The skipped answer is shown before money is taken.
  await expect(page.getByText('Canal: Mostrador principal')).toBeVisible();
  await page.getByRole('button', { name: /Finalizar/ }).click();
  checkout.outcome = 'flow.completed';
  await expect(page.getByText('Venta registrada')).toBeVisible();
  expect(ringUps.at(-1)?.url).toBe(
    '/api/sales/sales-channel/sales-channel-counter/sell',
  );
});

test('addresses a channel tab as a definition', async ({ page }) => {
  await page.goto('/workspace?tab=master:sales-channel');

  await expect(
    page.getByRole('cell', { name: 'Mostrador principal', exact: true }),
  ).toBeVisible();
});

test('addresses the till as a wizard', async ({ page }) => {
  // `wizard:counter-sale`, not `master:` — the address is the taxonomy
  // serialized, so a lie here is one the registry then has to keep (ADR 0042).
  await page.goto('/workspace?tab=wizard:counter-sale');

  // The seed's one counter channel is chosen, so the till opens on its lines.
  await expect(page.getByRole('combobox', { name: 'Producto' })).toBeVisible();
});

test('rings up a sale through the channel’s own sell verb, and waits on its checkout', async ({
  page,
  network,
}) => {
  const checkout = scriptStream(network, TILL_FLOW_ID);
  await page.goto('/sales/counter-sale');

  await page
    .getByRole('combobox', { name: 'Producto' })
    .selectOption('product-offering-1');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  // Tender codes are copy: no wire value reaches a Spanish-speaking cashier.
  const tender = page.getByRole('combobox', { name: 'Forma de pago' });
  await expect(tender.getByRole('option', { name: 'Efectivo' })).toBeAttached();
  await expect(tender).not.toContainText(/\b(cash|card|voucher|transfer)\b/);
  await page.getByRole('button', { name: 'Continuar' }).click();
  // 6499 minor units is Q 64.99, never "6499 GTQ" (#524).
  await expect(page.getByText(/Total: Q\s64\.99/)).toBeVisible();
  await page.getByRole('button', { name: /Finalizar/ }).click();

  // Accepted is not sold: the till waits until the checkout completes.
  await expect(page.getByText('Venta registrada')).toHaveCount(0);
  checkout.outcome = 'flow.completed';
  await expect(page.getByText('Venta registrada')).toBeVisible();
  // The order the sale wrote, by its number, and a way to open it (#784).
  await expect(page.getByTestId('counter-sale-order-number')).toHaveText(
    `Pedido ${TILL_ORDER_NUMBER}`,
  );
  await expect(
    page.getByRole('link', { name: 'Abrir el pedido' }),
  ).toHaveAttribute('href', /\/order\/product-order\/product-order-till-1$/);
  // The verb bound to the channel, under a key so a retried charge is one
  // checkout — and a body with no price in it, because the service re-prices.
  const sale = ringUps.at(-1);
  expect(sale?.url).toBe('/api/sales/sales-channel/sales-channel-counter/sell');
  expect(sale?.idempotencyKey).toMatch(/^".+"$/);
  expect(sale?.body).toEqual({
    paymentMethod: 'cash',
    // Nothing typed at the till: documented to a consumidor final.
    buyerTax: { idType: 'cf' },
    lines: [{ offeringId: 'product-offering-1', quantity: 1 }],
  });
});

test('a scanner puts two pieces on the sale with two scans (#784)', async ({
  page,
}) => {
  await page.goto('/sales/counter-sale');
  const search = page.getByRole('searchbox');

  // A scanner types its code and Enter; a piece goes straight on the sale.
  await search.fill('taza');
  await search.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Quitar Taza de cerámica' }),
  ).toBeVisible();
  await expect(search).toHaveValue('');
  await search.fill('taza');
  await search.press('Enter');

  await expect(page.getByTestId('counter-sale-running-total')).toHaveText(
    /Total: Q\s129\.98/,
  );
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByTestId('counter-sale-to-collect')).toHaveText(
    /Por cobrar: Q\s129\.98/,
  );
});

test('offers what the vendor suggests beside the line just scanned, and adds it (ADR 0087)', async ({
  page,
}) => {
  await page.goto('/sales/counter-sale');
  const search = page.getByRole('searchbox');
  await search.fill('taza');
  await search.press('Enter');

  const suggestions = page.getByTestId('counter-sale-suggestions');
  await expect(suggestions).toContainText('Sugerido con Taza de cerámica');
  await suggestions
    .getByRole('button', { name: 'Agregar Plato de cerámica' })
    .click();

  await expect(
    page.getByRole('button', { name: 'Quitar Plato de cerámica' }),
  ).toBeVisible();
  await expect(page.getByTestId('counter-sale-running-total')).toHaveText(
    /Total: Q\s109\.99/,
  );
  await expect(suggestions).toBeHidden();
});
