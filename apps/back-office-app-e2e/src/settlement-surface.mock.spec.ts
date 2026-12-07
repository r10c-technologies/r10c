import { seedSession } from '@entifix/testing-e2e/playwright';

import { disbursements, expect, record, test } from './support/fixtures';

/**
 * The settlement surface: a vendor's commercial terms, and what they are owed.
 *
 * Mock-only, and for the shape of what is asserted rather than the data: these
 * journeys are about which tier each screen lands in and which affordances the
 * browser renders, and the served descriptor that decides the second is stubbed
 * verbatim in `fixtures.ts`. The service's half is `settlement-service-e2e`, and
 * the fold itself is live by construction — it is two bus messages meeting, and
 * a broker stubbed in a browser test would assert that a page can render a row.
 */

/**
 * ⚠️ **The claim worth pinning hardest.** Every other domain shell contributes
 * screens of one kind; this one spans two tiers, and by ADR 0033's own test: an
 * agreement is authored and every settled sale then references it, while a
 * ledger line, a run and a payout are each produced by a process. A regression
 * here would file a payout under a heading that says a person wrote it.
 */
/**
 * The suite's session is a vendor's, so the sidebar speaks to them (#559):
 * "Mi acuerdo", "Mis comisiones", "Mis pagos". The run item has no vendor
 * variant and keeps its plain name.
 */
test('files agreements under Definiciones and the statement under Operaciones', async ({
  page,
}) => {
  await page.goto('/settlement/agreement');

  await expect(
    page
      .getByRole('group', { name: 'Definiciones' })
      .getByRole('link', { name: 'Mi acuerdo', exact: true }),
  ).toBeVisible();

  const operations = page.getByRole('group', { name: 'Operaciones' });
  await expect(
    operations.getByRole('link', { name: 'Mis comisiones', exact: true }),
  ).toBeVisible();
  await expect(
    operations.getByRole('link', {
      name: 'Cortes de liquidación',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    operations.getByRole('link', { name: 'Mis pagos', exact: true }),
  ).toBeVisible();
});

test('lists the vendor’s agreement under their own words', async ({ page }) => {
  await page.goto('/settlement/agreement');

  // Every row a vendor is served is theirs, so the list is titled for them
  // and carries no column repeating their own name (#559).
  await expect(
    page.getByRole('heading', { level: 1, name: 'Mi acuerdo' }),
  ).toBeVisible();
  // A rate reads as the percentage a merchant knows, never basis points.
  await expect(page.getByRole('cell', { name: /^8\s%$/ })).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Vendedor' }),
  ).toHaveCount(0);
});

test('reads a vendor’s payouts as theirs, on the page and in its tab', async ({
  page,
}) => {
  await page.goto('/settlement/vendor-payout');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Mis pagos' }),
  ).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Vendedor' }),
  ).toHaveCount(0);

  // The tab is captioned from the same table the page's heading reads.
  await page.goto('/workspace?tab=operation%3Avendor-payout');
  await expect(page.getByRole('tab', { name: /Mis pagos/ })).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Vendedor' }),
  ).toHaveCount(0);
});

/**
 * ⚠️ **No Save, and no client-side flag makes it so.** No role holds
 * `settlement-management:agreement:write`, so the served descriptor answers
 * `["read"]` and the form renders in read mode. Asserted by **role** rather than
 * by label, so a Save that came back under a different caption would still fail
 * this.
 */
test('opens an agreement read-only for an admin', async ({ page }) => {
  await page.goto('/settlement/agreement/agreement-e2e-organization');

  await expect(page.getByRole('button', { name: 'Guardar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);
});

/**
 * ⚠️ **The distinction the whole per-channel feature exists for.** An absent
 * rate means "charge the default"; a `0` means "take nothing at this counter".
 * The seeded agreement has `counter: 0` and no entry for any other channel, so
 * a control that coerced absent into `0` — or `0` into absent — fails here.
 */
test('shows an absent channel rate and a zero one as different values', async ({
  page,
}) => {
  await page.goto('/settlement/agreement/agreement-e2e-organization');

  await expect(page.getByText('counter: 0')).toBeVisible();
  await expect(page.getByText('storefront')).toHaveCount(0);
});

test('shows the ledger line behind a payout', async ({ page }) => {
  await page.goto('/settlement/commission-entry');

  // Named by its order's number, never the order's id (#566).
  const line = record(page, '7KQ4-M2XD');
  await expect(line).toBeVisible();
  // The base and the cut, both on the line, as money (#596). A payout is the
  // first minus the second, which is why the entry captures the base at all.
  await expect(line.getByText(/^Q\s25\.00$/)).toBeVisible();
  await expect(line.getByText(/^Q\s2\.00$/)).toBeVisible();
});

test('shows what the vendor is owed, not what the platform kept', async ({
  page,
}) => {
  await page.goto('/settlement/vendor-payout');

  // Q 25.00 sold less Q 2.00 commission. The amount that would appear if a
  // payout folded the commissions instead is Q 2.00, and it must not.
  await expect(page.getByRole('cell', { name: /^Q\s23\.00$/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /^Q\s2\.00$/ })).toHaveCount(0);
});

test('opens a payout read-only', async ({ page }) => {
  await page.goto('/settlement/vendor-payout/vendor-payout-1');

  await expect(page.getByRole('button', { name: 'Guardar' })).toHaveCount(0);
  // `id` is hidden on every generated settlement screen, as it is everywhere.
  await expect(page.getByLabel('ID', { exact: true })).toHaveCount(0);
});

/**
 * Both tiers address their tabs by their own screen type, which is what the
 * surface carrying `screenType` rather than hard-coding one buys. A shell that
 * hard-coded `master` would put `master:vendor-payout` in the URL and the
 * registry would then have to keep that lie.
 */
test('round-trips both tiers through the workspace', async ({ page }) => {
  await page.goto('/workspace?tab=master%3Aagreement');
  await expect(page).toHaveURL(/tab=master%3Aagreement/);

  await page.goto('/workspace?tab=operation%3Avendor-payout');
  await expect(page).toHaveURL(/tab=operation%3Avendor-payout/);

  await page.goto('/workspace?tab=operation%3Avendor-payout%3Avendor-payout-1');
  await expect(page).toHaveURL(
    /tab=operation%3Avendor-payout%3Avendor-payout-1/,
  );
});

test('an operator reads the same items in the operator’s words', async ({
  context,
  page,
}) => {
  // Re-seeded on the same context, so the mocks stay installed: the access
  // cookie is replaced with an operator's.
  await seedSession(context, {
    roles: ['admin'],
    partyRole: 'operator',
    entitlements: ['settlement-management'],
  });
  await page.goto('/settlement/agreement');

  const operations = page.getByRole('group', { name: 'Operaciones' });
  await expect(
    operations.getByRole('link', { name: 'Pagos a vendedores', exact: true }),
  ).toBeVisible();

  // Reading across vendors, the operator gets the column, and the vendor
  // reads as its name from the published-vendor projection, never as the
  // organization id the agreement holds (#552, #559).
  await expect(
    page.getByRole('heading', { level: 1, name: 'Acuerdos' }),
  ).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Vendedor' }),
  ).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'Cerámica Demo', exact: true }),
  ).toBeVisible();
});

test.describe('as the operator', () => {
  test.beforeEach(async ({ context }) => {
    await seedSession(context, {
      roles: ['super-admin'],
      partyRole: 'operator',
    });
  });

  test('records the transfer that paid an owed payout (ADR 0058 §9)', async ({
    page,
  }) => {
    await page.goto('/es/settlement/vendor-payout/vendor-payout-1');

    await page
      .getByRole('button', { name: 'Registrar la transferencia' })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('disbursement-amount')).toContainText(
      '23.00',
    );
    await dialog.getByLabel('Referencia de la transferencia').fill('TRF-0042');
    await dialog
      .getByRole('button', { name: 'Registrar la transferencia' })
      .click();

    await expect
      .poll(() => disbursements)
      .toContainEqual({
        id: 'vendor-payout-1',
        body: { transferReference: 'TRF-0042' },
      });
  });

  test('offers nothing to disburse on a carried claw-back', async ({
    page,
  }) => {
    await page.goto('/es/settlement/vendor-payout/vendor-payout-2');

    await expect(page.getByText('Arrastrado')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Registrar la transferencia' }),
    ).toHaveCount(0);
  });
});
