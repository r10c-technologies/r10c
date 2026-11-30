import { expect, test } from './support/fixtures';
import { openVerb } from './support/verbs';

/**
 * What to suggest beside an offering (ADR 0087). The verb needs the ids, so
 * it opens the suggestions form; the mock refuses any body but the plate.
 */
test('suggests another offering beside this one, through the form the verb names', async ({
  page,
}) => {
  await page.goto('/es/catalog/product-offering/offering-priced');

  const verb = 'Sugerir con este producto';
  await openVerb(page, verb);
  const form = page.getByRole('dialog', { name: verb });
  await expect(
    form.getByText(/Hasta cuatro de tus otros productos/),
  ).toBeVisible();
  await form.getByRole('button', { name: 'Agregar una sugerencia' }).click();
  await form
    .getByRole('combobox', { name: 'Se sugiere con' })
    .selectOption({ label: 'Plato hondo' });
  // The offering itself is never offered as its own suggestion.
  await expect(
    form.getByRole('option', { name: 'Taza esmaltada' }),
  ).toHaveCount(0);
  await form.getByRole('button', { name: verb }).click();

  await expect(form).toBeHidden();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(
    0,
  );
});
