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
import { openVerb } from './support/verbs';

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
  // The till's journey starts from the channels the seed declares, whatever a
  // journey before it left.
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
    .getByRole('link')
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
  await openVerb(page, 'Registrar abono');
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

test('pays held credit back in cash (ADR 0089 §6)', async ({ page }) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await openVerb(page, 'Devolver saldo a favor');
  const form = page.getByRole('dialog', { name: 'Devolver saldo a favor' });

  await form.getByRole('textbox', { name: 'Importe' }).fill('10');
  await form.getByRole('textbox', { name: 'Referencia' }).fill('CAJA-1');
  await form.getByRole('button', { name: 'Devolver saldo a favor' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('refund-credit');
  expect(customerVerbs.at(-1)?.body).toEqual({
    amount: 1000,
    currency: 'GTQ',
    reference: 'CAJA-1',
  });
});

test('waives open interest, at most what is still charged (ADR 0091 §4)', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await openVerb(page, 'Condonar intereses');
  const form = page.getByRole('dialog', { name: 'Condonar intereses' });

  await expect(form.getByTestId('interest-waiver-open')).toHaveText(
    /Q\s?3\.00/,
  );
  await form.getByRole('textbox', { name: 'Importe' }).fill('3');
  await form.getByRole('textbox', { name: 'Referencia' }).fill('Cliente fiel');
  await form.getByRole('button', { name: 'Condonar intereses' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('waive-interest');
  expect(customerVerbs.at(-1)?.body).toEqual({
    amount: 300,
    currency: 'GTQ',
    reference: 'Cliente fiel',
  });
});

test('offers the customer import from the customers’ list', async ({
  page,
}) => {
  await page.goto('/es/sales/customer');

  await page
    .getByRole('main')
    .getByRole('link', { name: 'Importar clientes' })
    .click();

  await expect(page).toHaveURL(/\/wizards\/import-customers$/);
});

test('mails the statement to the address on file', async ({ page }) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await openVerb(page, 'Enviar estado de cuenta');
  const form = page.getByRole('dialog', { name: 'Enviar estado de cuenta' });

  await expect(form.getByTestId('statement-mail-to')).toHaveText(
    'El estado de cuenta se enviará a compras@constructora-sol.test.',
  );
  await form.getByRole('button', { name: 'Enviar estado de cuenta' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('send-statement');
  expect(customerVerbs.at(-1)?.body).toEqual({ language: 'es' });
});

test('lays the statement out for paper, outside the back office', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  const printed = page.waitForEvent('popup');
  await page
    .getByRole('region', { name: 'Estado de cuenta' })
    .getByRole('link', { name: 'Imprimir o guardar PDF' })
    .click();
  const paper = await printed;

  await expect(paper).toHaveURL(
    /\/sales\/customer\/customer-constructora-sol\/statement$/,
  );
  await expect(
    paper.getByRole('heading', { level: 1, name: 'Estado de cuenta' }),
  ).toBeVisible();
  await expect(paper.getByText('Constructora Sol')).toBeVisible();
  await expect(paper.getByTestId('customer-statement-line')).toHaveCount(2);
  // No chrome: nothing to navigate to from a page meant for paper.
  await expect(paper.getByRole('navigation')).toHaveCount(0);
  await expect(paper.getByRole('button', { name: 'Imprimir' })).toBeVisible();
});

test('sells to the customer on account at their own price, and names them on the sale', async ({
  page,
  network,
}) => {
  scriptStream(network, TILL_FLOW_ID);
  await page.goto('/es/sales/counter-sale');

  // The seed's one counter is chosen for the vendor, so the till opens on the
  // lines (the storefront channel is never offered, #784).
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

test('sets a customer’s credit limit, in the account’s currency', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await openVerb(page, 'Definir límite de crédito');
  const form = page.getByRole('dialog', {
    name: 'Definir límite de crédito',
  });
  await form.getByRole('textbox', { name: 'Límite de crédito' }).fill('7500');
  await form.getByRole('button', { name: 'Definir límite de crédito' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('set-credit-limit');
  expect(customerVerbs.at(-1)?.body).toEqual({
    creditLimit: 750_000,
    currency: 'GTQ',
  });
});

test('invites a customer to the shop, at the address on file (ADR 0093 §3)', async ({
  page,
}) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await openVerb(page, 'Invitar a la tienda');
  const form = page.getByRole('dialog', { name: 'Invitar a la tienda' });

  await expect(form).toContainText(
    'La invitación para comprar al crédito en la tienda se enviará a compras@constructora-sol.test.',
  );
  await form.getByRole('button', { name: 'Invitar a la tienda' }).click();

  await expect.poll(() => customerVerbs.at(-1)?.verb).toBe('invite-buyer');
  expect(customerVerbs.at(-1)?.body).toEqual({ language: 'es' });
});
