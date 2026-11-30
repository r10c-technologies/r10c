import {
  characteristicWrites,
  expect,
  record,
  test,
} from './support/fixtures';
import { openVerb } from './support/verbs';

/**
 * A version in design declares what a product of it has (ADR 0014): one row
 * resolved to a dictionary term that applies to its category, one of the
 * vendor's own. The mock keeps what the designer sent.
 */
test('declares characteristics on a version in design, one from the dictionary', async ({
  page,
}) => {
  await page.goto('/es/catalog/product/product-4');

  const verb = 'Definir características';
  await openVerb(page, verb);
  const form = page.getByRole('dialog', { name: verb });
  await expect(form.getByTestId('characteristics-none')).toBeVisible();

  await form.getByRole('button', { name: 'Agregar una característica' }).click();
  await form
    .getByRole('combobox', { name: 'Término del diccionario' })
    .selectOption({ label: 'Rosca' });
  await expect(form.getByRole('textbox', { name: 'Código' })).toHaveValue(
    'threadDesignation',
  );
  await expect(form.getByRole('textbox', { name: 'Opciones' })).toHaveValue(
    'M6, M8',
  );

  await form.getByRole('button', { name: 'Agregar una característica' }).click();
  const own = form.getByRole('group', { name: 'Característica 2' });
  await own.getByRole('textbox', { name: 'Nombre' }).fill('Acabado');
  await own.getByRole('textbox', { name: 'Código' }).fill('acabado');
  await form.getByRole('button', { name: verb }).click();

  await expect(form).toBeHidden();
  expect(characteristicWrites.at(-1)).toEqual({
    id: 'product-4',
    characteristics: [
      {
        code: 'threadDesignation',
        label: 'Rosca',
        valueType: 'enum',
        termId: 'term-thread',
        choices: 'M6, M8',
      },
      { code: 'acabado', label: 'Acabado', valueType: 'string' },
    ],
  });
});

/** The dictionary is operator vocabulary, listed beside phone models. */
test('lists the dictionary terms', async ({ page }) => {
  await page.goto('/es/catalog/dictionary-term');
  await expect(
    page.getByRole('heading', { name: 'Términos del diccionario' }),
  ).toBeVisible();
  await expect(record(page, 'threadDesignation')).toContainText('Rosca');
});
