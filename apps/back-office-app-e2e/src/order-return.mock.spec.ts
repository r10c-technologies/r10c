import {
  expect,
  FULFILLED_ORDER_ID,
  RETURN_FLOW_ID,
  returnsAsked,
  test,
} from './support/fixtures';
import { scriptStream } from './support/flow-stream';
import { openVerb } from './support/verbs';

/**
 * A vendor taking goods back on a fulfilled order (ADR 0089): the order page
 * lists the returns it already made, and the `return` verb opens a form of
 * the lines left to return, answers `202`, and settles by push.
 */
test('lists an order’s returns, and records a return of what is left', async ({
  page,
  network,
}) => {
  const flow = scriptStream(network, RETURN_FLOW_ID);
  await page.goto(`/es/order/product-order/${FULFILLED_ORDER_ID}`);

  const returns = page.getByTestId('order-returns');
  await expect(returns).toContainText('No encendía');
  await expect(returns).toContainText('NC-0001');

  await openVerb(page, 'Registrar devolución');
  const form = page.getByRole('dialog', { name: 'Registrar devolución' });
  await form.getByRole('spinbutton', { name: 'Aurora Desk Lamp' }).fill('2');
  await form.getByRole('textbox', { name: 'Motivo' }).fill('Talla equivocada');
  await form.getByRole('button', { name: 'Registrar devolución' }).click();

  await expect
    .poll(() => returnsAsked.at(-1)?.orderId)
    .toBe(FULFILLED_ORDER_ID);
  expect(returnsAsked.at(-1)?.body).toEqual({
    lines: [{ itemIndex: 0, quantity: 2 }],
    reason: 'Talla equivocada',
  });
  flow.outcome = 'flow.completed';
});
