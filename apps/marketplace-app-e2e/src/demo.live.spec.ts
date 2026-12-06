import { baseTest as test, expect } from '@entifix/testing-e2e/playwright';
import { DEMO_SCRIPTS, type DemoStep } from '@r10c/capabilities/demo-scripts';
import {
  DEMO_BUYER,
  sampleOfferingId,
  SEEDED_VENDORS,
  type SeededVendor,
} from '@r10c/utils-ts-fleet';

import { closeStage, stagedReceipt } from './support/demo-stage';

/**
 * The demo script's storefront steps, walked against a staged lab as
 * Katherine (ADR 0095 §5): each step opened at the moment `demo:stage` left
 * for it, with what the presenter clicks asserted on screen.
 *
 * ⚠️ **It walks; it does not click through**, as the back office's walk does
 * not: the stage makes every write through the same routes, and the walk
 * proves a presenter finds it without spending what the stage left. A
 * receipt is opened the way the buyer's own browser holds it — the
 * `r10c_receipt` cookie with the nonce the stage derived from the moment's
 * name; signing in goes through the identity provider's hosted login.
 *
 * A scripted step with no action here fails.
 *
 * ```sh
 * pnpm run mp:dev:reset && pnpm run demo:stage
 * E2E_PROFILE=live pnpm nx e2e marketplace-app-e2e -- demo.live
 * ```
 */

const ORIGIN = process.env['MARKETPLACE_APP_URL'] ?? 'http://localhost:3000';

/** Katherine's password, as the identity provider's seed sets it (ADR 0095 §2). */
const PASSWORD = 'Password123!';

type Page = import('@playwright/test').Page;
type Action = (page: Page, vendor: SeededVendor) => Promise<void>;

/** Sign Katherine in through the hosted login, back to Mi cuenta. */
const signIn = async (page: Page) => {
  await page.goto(
    `/api/auth/oidc/start?redirect=${encodeURIComponent('/es/account')}`,
  );
  await page.getByTestId('username-text-input').fill(DEMO_BUYER.email);
  await page.getByTestId('username-text-input').press('Enter');
  await page.getByTestId('password-text-input').fill(PASSWORD);
  await page.getByTestId('password-text-input').press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Tus cuentas con vendedores' }),
  ).toBeVisible({ timeout: 30_000 });
};

const setCookie = (page: Page, name: string, value: string) =>
  page.context().addCookies([{ name, value, url: ORIGIN }]);

/** Hold `moment`'s receipt as the buyer's browser does, and open it. */
const openReceipt = async (page: Page, moment: string) => {
  const receipt = await stagedReceipt(moment);
  await setCookie(page, 'r10c_receipt', JSON.stringify(receipt));
  await page.goto(`/es/order/status/${encodeURIComponent(receipt.groupId)}`);
};

/** A cart holding `quantity` of `key`, in the scale of its unit. */
const cartWith = async (
  page: Page,
  vendor: SeededVendor,
  key: string,
  quantity: number,
) => {
  await setCookie(
    page,
    'r10c_cart',
    `${sampleOfferingId(vendor, key)}:${String(quantity)}`,
  );
};

const button = (page: Page, name: string) =>
  expect(page.getByRole('button', { name, exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });

/** A piece each store sells by the unit, as the stage buys it. */
const PIECE: Readonly<Record<SeededVendor['vertical'], string>> = {
  hardware: 'martillo-16',
  'phone-accessories': 'funda-silicon-a15',
  'shoemaking-supplies': 'plantilla-eva',
};

/** What a buyer finds at each step, by the step's key. */
const STEP_ACTIONS: Readonly<Record<string, Action>> = {
  'buy-by-the-metre': async (page, vendor) => {
    // Two and a half metres, in the metre's scale (ADR 0082 §2).
    await cartWith(page, vendor, 'cable-thhn-12', 2500);
    await page.goto('/es/cart');
    await expect(
      page.getByRole('spinbutton', { name: /^Cantidad de Cable THHN/ }),
    ).toHaveValue('2.5', { timeout: 30_000 });
  },
  'buy-by-the-yard': async (page, vendor) => {
    await cartWith(page, vendor, 'cuerina-negra', 1500);
    await page.goto('/es/cart');
    await expect(
      page.getByRole('spinbutton', { name: /^Cantidad de Cuerina/ }),
    ).toHaveValue('1.5', { timeout: 30_000 });
  },
  'my-account': async (page, vendor) => {
    await signIn(page);
    await expect(
      page.getByRole('link', {
        name: `Ver estado de cuenta de ${vendor.name}`,
      }),
    ).toBeVisible();
  },
  'buy-on-account': async (page, vendor) => {
    await signIn(page);
    await cartWith(page, vendor, PIECE[vendor.vertical], 1);
    await page.goto('/es/cart/review');
    await expect(
      page.getByTestId(`review-credit-${vendor.organizationId}`),
    ).toBeVisible({ timeout: 30_000 });
  },
  'ask-to-return': async (page, vendor) => {
    await openReceipt(page, `${vendor.slug}-delivered`);
    // A disclosure on the receipt, its summary the thing she clicks.
    await expect(
      page
        .getByRole('main')
        .getByText('Solicitar una devolución', { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  },
  'accept-adjustment': async page => {
    await openReceipt(page, 'hardware-store-adjusted');
    await button(page, 'Aceptar ajuste');
  },
  'see-ratings': async (page, vendor) => {
    await page.goto(`/es/p/${sampleOfferingId(vendor, 'martillo-16')}`);
    await expect(page.getByText(/★\s?\d/).first()).toBeVisible({
      timeout: 30_000,
    });
  },
  'filter-by-my-phone': async page => {
    await page.goto('/es');
    await page
      .getByRole('link', { name: 'Accesorios para celular' })
      .first()
      .click();
    await expect(page.getByText('Mi teléfono').first()).toBeVisible({
      timeout: 30_000,
    });
  },
};

test.afterAll(closeStage);

for (const vendor of SEEDED_VENDORS) {
  const steps = DEMO_SCRIPTS[vendor.vertical].filter(
    (step: DemoStep) => step.persona === 'buyer',
  );

  test.describe(`${vendor.vertical}, as ${DEMO_BUYER.name}`, () => {
    for (const step of steps)
      test(step.key, async ({ page }) => {
        const action = STEP_ACTIONS[step.key];
        expect(
          action,
          `no walk for the scripted step '${step.key}'`,
        ).toBeDefined();
        await (action as Action)(page, vendor);
      });
  });
}
