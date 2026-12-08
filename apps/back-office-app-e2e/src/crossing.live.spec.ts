import { randomUUID } from 'node:crypto';

import {
  baseTest as test,
  expect,
  seedSession,
} from '@entifix/testing-e2e/playwright';
import { SEEDED_VENDORS } from '@r10c/utils-ts-fleet';

/**
 * An operator's crossing into one shop, on the real fleet (ADR 0012, #838):
 * the platform's operator goes in from the shop's record with a reason and a
 * time, reads as the shop and writes nothing; opened to act, writes; the
 * shop's own admin finds the crossing in their access log; and leaving puts
 * the operator back in their own scope.
 *
 * ```sh
 * pnpm run back-office:dev:reset
 * E2E_PROFILE=live pnpm nx e2e back-office-app-e2e -- crossing.live
 * ```
 */
const OPERATOR = 'ada@example.com';
const SHOP_ADMIN = 'alan@example.com';
const SHOP = SEEDED_VENDORS.find(vendor => vendor.vertical === 'hardware');

type Page = import('@playwright/test').Page;

const shop = () => {
  if (SHOP === undefined) throw new Error('no seeded hardware store');
  return SHOP;
};

/** The shop's WhatsApp number as it stands, written back unchanged. */
const whatsappOf = async (page: Page) => {
  const res = await page.request.get(
    `/api/organization/${shop().organizationId}`,
  );
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    data?: { whatsappNumber?: string };
    whatsappNumber?: string;
  };
  return (body.data ?? body).whatsappNumber ?? '';
};

const setWhatsapp = async (page: Page, number: string) =>
  (
    await page.request.post(
      `/api/organization/${shop().organizationId}/set-whatsapp-number`,
      { data: { number } },
    )
  ).status();

/** Go into the shop from its record; answers the reason it was opened for. */
const goIn = async (page: Page, write: boolean) => {
  const reason = `live pass ${randomUUID().slice(0, 8)}`;
  await page.goto(`/es/organizations/${shop().organizationId}`);
  const entry = page.getByTestId('crossing-entry');
  await expect(entry).toBeVisible({ timeout: 20_000 });
  await entry.getByTestId('crossing-reason').fill(reason);
  await entry.getByTestId('crossing-minutes').fill('10');
  if (write) await entry.getByTestId('crossing-write').check();
  await entry.getByTestId('crossing-open').click();
  await expect(page.getByTestId('acting-banner')).toHaveAttribute(
    'data-mode',
    write ? 'act' : 'read',
    { timeout: 20_000 },
  );
  return reason;
};

const leave = async (page: Page) => {
  await page.getByTestId('crossing-leave').click();
  await expect(page.getByTestId('acting-banner')).toHaveCount(0, {
    timeout: 20_000,
  });
};

test.describe('an operator’s crossing', () => {
  test('reads as the shop, writes nothing, is logged for the shop, and ends', async ({
    page,
    context,
    browser,
  }) => {
    await seedSession(context, { identifier: OPERATOR });
    const reason = await goIn(page, false);

    const number = await whatsappOf(page);
    expect(await setWhatsapp(page, number)).toBe(403);

    const admin = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
    });
    try {
      await seedSession(admin, { identifier: SHOP_ADMIN });
      const log = await (await admin.newPage()).request.get('/api/crossing');
      expect(log.status()).toBe(200);
      const body = (await log.json()) as {
        data?: { items?: { reason: string; organizationId: string }[] };
      };
      const rows = body.data?.items ?? [];
      expect(rows.map(row => row.reason)).toContain(reason);
      expect(
        rows.every(row => row.organizationId === shop().organizationId),
      ).toBe(true);
    } finally {
      await admin.close();
    }

    await leave(page);
  });

  test('writes as the shop when opened to act', async ({ page, context }) => {
    await seedSession(context, { identifier: OPERATOR });
    await goIn(page, true);

    expect(await setWhatsapp(page, await whatsappOf(page))).toBe(200);

    await leave(page);
  });
});
