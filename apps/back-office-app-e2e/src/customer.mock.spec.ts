import {
  customerVerbs,
  expect,
  ringUps,
  salesChannelBackend,
  test,
  TILL_FLOW_ID,
} from './support/fixtures';
import { scriptStream } from './support/flow-stream';
import { salesChannelSeed } from './support/sales-seed';

/**
 * A vendor's own customers (ADR 0088): where they are filed, their
 * statement, the verbs that set their prices and take a payment on account,
 * and the till selling to one of them on account. What the service decides —
 * the limit, the charge, the credit — is the live journey's
 * (`fleet-e2e/src/commerce/customer-account.live.spec.ts`); this file asserts
 * what the screens show and what they send.
 */
test.beforeEach(() => {
  customerVerbs.length = 0;
  // The till's journey starts from the two channels the seed declares, whatever
  // a journey before it left.
  salesChannelBackend.seed(salesChannelSeed);
});

test('files customers under Definiciones and shows a customer’s statement', async ({
  page,
}) => {
  await page.goto('/es/sales/customer');

  await expect(
    page
      .getByRole('group', { name: 'Definiciones' })
      .getByRole('link', { name: 'Clientes', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('cell', { name: 'Constructora Sol', exact: true })
    .click();

  const statement = page.getByRole('region', { name: 'Estado de cuenta' });
  await expect(statement.getByTestId('customer-statement-balance')).toHaveText(
    /Q\s?120\.00/,
  );
  await expect(statement.getByTestId('customer-aging-over90')).toHaveText(
    /Q\s?20\.00/,
  );
  await expect(statement.getByTestId('customer-statement-line')).toHaveCount(2);
});

test('sets a customer’s own price through the form its verb names', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await page.getByRole('button', { name: 'Definir precios' }).click();
  const form = page.getByRole('dialog', { name: 'Definir precios' });

  await expect(form.getByTestId('customer-price-row')).toHaveCount(1);
  await form.getByRole('button', { name: 'Agregar precio' }).click();
  await form
    .getByRole('combobox', { name: 'Producto' })
    .last()
    .selectOption('product-offering-2');
  await form.getByRole('textbox', { name: 'Precio' }).last().fill('40');
  await form.getByRole('button', { name: 'Definir precios' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('set-prices');
  expect(customerVerbs.at(-1)?.body).toEqual({
    prices: [
      { offeringId: 'product-offering-1', amount: 5000 },
      { offeringId: 'product-offering-2', amount: 4000 },
    ],
    revision: 1,
  });
});

test('takes a payment on account, beside what the customer owes', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await page.getByRole('button', { name: 'Registrar abono' }).click();
  const form = page.getByRole('dialog', { name: 'Registrar abono' });

  await expect(form.getByTestId('account-payment-owed')).toHaveText(
    /Q\s?120\.00/,
  );
  await form.getByRole('textbox', { name: 'Importe' }).fill('50');
  await form.getByRole('textbox', { name: 'Referencia' }).fill('REC-77');
  await form.getByRole('button', { name: 'Registrar abono' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('record-payment');
  expect(customerVerbs.at(-1)?.body).toEqual({
    amount: 5000,
    currency: 'GTQ',
    reference: 'REC-77',
  });
});

test('sells to the customer on account at their own price, and names them on the sale', async ({
  page,
  network,
}) => {
  scriptStream(network, TILL_FLOW_ID);
  await page.goto('/es/sales/counter-sale');

  await page.getByRole('radio', { name: 'Mostrador principal' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page
    .getByRole('combobox', { name: 'Producto' })
    .selectOption('product-offering-1');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();

  const tender = page.getByRole('combobox', { name: 'Forma de pago' });
  // On account is offered once a customer is named, never before.
  await expect(tender.getByRole('option', { name: 'Al crédito' })).toHaveCount(
    0,
  );
  await page
    .getByRole('combobox', { name: 'Cliente' })
    .selectOption('customer-constructora-sol');
  await tender.selectOption('account');
  await expect(page.getByTestId('counter-sale-available')).toHaveText(
    /Q\s?4,880\.00/,
  );
  // Q50 the cup, their price, where the list says Q64.99.
  await expect(page.getByTestId('counter-sale-to-collect')).toHaveText(
    /Q\s?50\.00/,
  );
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByTestId('counter-sale-summary-customer')).toHaveText(
    /Constructora Sol/,
  );
  await page.getByRole('button', { name: /Finalizar/ }).click();

  await expect.poll(() => ringUps.length).toBeGreaterThan(0);
  expect(ringUps.at(-1)?.body).toMatchObject({
    paymentMethod: 'account',
    customerId: 'customer-constructora-sol',
  });
  expect(
    (ringUps.at(-1)?.body as { buyerTax?: unknown }).buyerTax,
  ).toBeUndefined();
});
