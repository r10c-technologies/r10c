import {
  DECLINED_REQUEST_ID,
  expect,
  RETURN_FLOW_ID,
  RETURN_REQUEST_ID,
  returnDecisions,
  test,
} from './support/fixtures';
import { scriptStream } from './support/flow-stream';
import { openVerb } from './support/verbs';

/**
 * A vendor deciding a buyer's return request (ADR 0090 §3): the request names
 * its order and lines by what a person reads, `accept` asks how the goods
 * come back and answers `202` with the return to follow, and `decline` asks
 * why, which the buyer is told.
 */
test('accepts a request for a courier to collect the goods', async ({
  page,
  network,
}) => {
  const flow = scriptStream(network, RETURN_FLOW_ID);
  await page.goto(`/es/order/return-request/${RETURN_REQUEST_ID}`);
  await expect(page.getByText('7KQ4-RTRN').first()).toBeVisible();
  await expect(page.getByText('Aurora Desk Lamp').first()).toBeVisible();

  await openVerb(page, 'Aceptar devolución');
  const form = page.getByRole('dialog', { name: 'Aceptar devolución' });
  await form.getByRole('radio', { name: 'La recoge un mensajero' }).check();
  await form.getByRole('button', { name: 'Aceptar devolución' }).click();

  await expect
    .poll(() => returnDecisions.at(-1))
    .toEqual({
      requestId: RETURN_REQUEST_ID,
      verb: 'accept',
      body: { mode: 'pickup' },
    });
  flow.outcome = 'flow.completed';
});

test('declines a request, saying why', async ({ page }) => {
  await page.goto(`/es/order/return-request/${DECLINED_REQUEST_ID}`);
  await openVerb(page, 'Rechazar devolución');
  const form = page.getByRole('dialog', { name: 'Rechazar devolución' });
  await form
    .getByRole('textbox', { name: 'Motivo del rechazo' })
    .fill('Pasaron más de treinta días');
  await form.getByRole('button', { name: 'Rechazar devolución' }).click();

  await expect
    .poll(() => returnDecisions.at(-1))
    .toEqual({
      requestId: DECLINED_REQUEST_ID,
      verb: 'decline',
      body: { reason: 'Pasaron más de treinta días' },
    });
});
