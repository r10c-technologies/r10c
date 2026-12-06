import type { Page } from '@playwright/test';

import { fillDelivery } from './support/delivery';
import { expect, scriptStream, test } from './support/stream-fixture';

/**
 * What a buyer does on a receipt after the sale: ask for a return of what was
 * delivered (ADR 0090 §2), and answer a seller's adjustment of a measured line
 * before paying (ADR 0092 §3). Plain form posts to server actions; what the
 * service decides is the live journey's, and this file asserts what the
 * receipt offers, what it sends, and what it says afterwards.
 */
const buy = async (
  page: Page,
  script: ReturnType<typeof scriptStream>,
  offeringId: string,
) => {
  await page.goto(`/es/p/${offeringId}`);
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
  await expect(page.getByTestId('order-id')).toBeVisible();
};

test('asks to return part of a delivered order, and reads the request back', async ({
  page,
  network,
}) => {
  await buy(page, scriptStream(network), 'offering-lona-tote');

  const panel = page.getByTestId('return-request-demo-organization');
  await panel.getByText('Solicitar una devolución').click();
  await panel.getByRole('textbox', { name: 'Lona Tote' }).fill('1');
  await panel.getByRole('combobox', { name: 'Motivo' }).selectOption('damaged');
  await panel.getByRole('button', { name: 'Enviar solicitud' }).click();

  await page.waitForURL(/returnRequest=requested/);
  await expect(page.getByTestId('return-request-done')).toBeVisible();
  await expect(
    page
      .getByTestId('return-request-status')
      .getByText('Devolución solicitada'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Retirar solicitud' }),
  ).toBeVisible();
});

test('accepts a seller’s adjustment of a measured line before paying', async ({
  page,
  network,
}) => {
  await buy(page, scriptStream(network), 'offering-eclipse-runner');

  const adjustment = page.locator('[data-testid^="adjustment-"]').first();
  await expect(adjustment).toContainText('El vendedor ajustó tu pedido');
  await expect(adjustment.getByTestId('adjustment-total')).toHaveText(
    /Q\s?99\.00/,
  );
  await adjustment.getByRole('button', { name: 'Aceptar ajuste' }).click();

  // The receipt follows the flow that applies it, so it never offers the
  // proposal it just answered again (ADR 0073).
  await page.waitForURL(/adjustment=accepted&flow=e2e-adjustment-[^&]+&order=/);
  await expect(page.getByTestId('adjustment-done')).toBeVisible();
  await expect(
    adjustment.getByRole('button', { name: 'Aceptar ajuste' }),
  ).toHaveCount(0);
  // The seller's own panel, not the alert above it that also says the answer
  // was sent.
  await expect(page.getByTestId('adjustment-e2e-vendor-down')).toContainText(
    'Aplicando el ajuste',
  );
});
