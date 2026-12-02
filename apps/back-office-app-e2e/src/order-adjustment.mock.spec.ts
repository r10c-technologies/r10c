import {
  adjustmentsAsked,
  AWAITING_LINK_ORDER_ID,
  expect,
  test,
} from './support/fixtures';
import { openVerb } from './support/verbs';

/**
 * A seller adjusting a measured line before the buyer pays (ADR 0092): the
 * `adjust-lines` verb opens a form of the lines that hold their own stock, at
 * what was ordered, and sends only what changed. What the service decides —
 * the margin, the price, the buyer's answer — is the live journey's.
 */
test('proposes what a line measured, from the order still waiting for its payment', async ({
  page,
}) => {
  await page.goto(`/es/order/product-order/${AWAITING_LINK_ORDER_ID}`);

  await openVerb(page, 'Ajustar cantidades');
  const form = page.getByRole('dialog', { name: 'Ajustar cantidades' });
  await expect(form).toContainText('Pedido: 1');
  await form.getByRole('spinbutton', { name: 'Aurora Desk Lamp' }).fill('2');
  await form.getByRole('button', { name: 'Ajustar cantidades' }).click();

  await expect
    .poll(() => adjustmentsAsked.at(-1)?.orderId)
    .toBe(AWAITING_LINK_ORDER_ID);
  expect(adjustmentsAsked.at(-1)?.body).toEqual({
    lines: [{ itemIndex: 0, quantity: 2 }],
  });
});
