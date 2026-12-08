import { expect, test } from './support/fixtures';

/**
 * Mi cuenta names the person, in words (MVP pre-flight, #697): it printed the
 * token's ids and the session's own id, which a merchant cannot read and a
 * screen should not show.
 */
test('the account page names the person, their address and their shop', async ({
  page,
}) => {
  await page.goto('/es/account');

  const main = page.getByRole('main');
  await expect(main).toContainText('Nombre Ada Lovelace');
  await expect(main).toContainText('Correo ada@example.com');
  await expect(main).toContainText('Tienda Demo Vendor');
  await expect(main).not.toContainText(/ID de usuario|Sujeto/);
});
