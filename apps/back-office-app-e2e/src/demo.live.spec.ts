import {
  baseTest as test,
  expect,
  seedSession,
} from '@entifix/testing-e2e/playwright';
import { DEMO_SCRIPTS, type DemoStep } from '@r10c/capabilities/demo-scripts';
import {
  SEEDED_STAFF,
  SEEDED_VENDORS,
  type SeededVendor,
} from '@r10c/utils-ts-fleet';

import {
  closeStage,
  stagedOrder,
  stagedReturnRequest,
} from './support/demo-stage';

/**
 * The demo script's back-office steps, walked against a staged lab
 * (ADR 0095 §5). The platform's operator signs in for the operator's steps,
 * then each vertical's store admin for theirs, and every step is opened at
 * the moment `demo:stage` left for it, with the affordance the presenter
 * clicks asserted on screen.
 *
 * ⚠️ **It walks; it does not click through.** A step's write is proven by the
 * stage, which makes it through the same routes; here the walk proves that a
 * presenter finds it — the screen, the record and the verb the register
 * names — and leaves the lab as the stage left it, so it runs any number of
 * times after one `pnpm run demo:stage`. A step whose record exists only once
 * an earlier step ran (a pickup after an acceptance, a request the buyer has
 * yet to ask) is walked to its screen.
 *
 * A scripted step with no action here fails, so the script cannot name a
 * click nobody walked.
 *
 * ```sh
 * pnpm run back-office:dev:reset && pnpm run demo:stage
 * E2E_PROFILE=live pnpm nx e2e back-office-app-e2e -- demo.live
 * ```
 */

/** Each sample store's admin (ADR 0095 §2). */
const ADMIN: Readonly<Record<SeededVendor['vertical'], string>> = {
  hardware: 'alan@example.com',
  'phone-accessories': 'margaret@example.com',
  'shoemaking-supplies': 'hedy@example.com',
};

type Page = import('@playwright/test').Page;
type Action = (page: Page, vendor: SeededVendor) => Promise<void>;

const button = (page: Page, name: string) =>
  expect(page.getByRole('button', { name, exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });

const screen = async (page: Page, path: string) => {
  await page.goto(`/es/${path}`);
  await expect(
    page.getByRole('main').getByRole('heading', { level: 1 }),
  ).toBeVisible({
    timeout: 20_000,
  });
};

const openOrder = async (page: Page, moment: string) => {
  const { orderId, number } = await stagedOrder(moment);
  await page.goto(`/es/order/product-order/${orderId}`);
  await expect(page.getByText(number).first()).toBeVisible({
    timeout: 20_000,
  });
};

const constructoraSol = async (page: Page) => {
  await page.goto('/es/sales/customer/customer-constructora-sol');
  await expect(
    page.getByRole('heading', { name: 'Estado de cuenta' }),
  ).toBeVisible({ timeout: 20_000 });
};

/** What a presenter finds at each step, by the step's key. */
const STEP_ACTIONS: Readonly<Record<string, Action>> = {
  'accept-return-by-courier': async page => {
    const id = await stagedReturnRequest('hardware-store-returning');
    await page.goto(`/es/order/return-request/${id}`);
    await button(page, 'Aceptar devolución');
  },
  'record-pickup': page => screen(page, 'fulfilment/shipping-order'),
  'adjust-measured-cut': async page => {
    await openOrder(page, 'hardware-store-measured');
    await button(page, 'Ajustar cantidades');
  },
  'overdue-statement': async page => {
    await constructoraSol(page);
    await expect(page.getByText('Antigüedad del saldo')).toBeVisible();
    await expect(page.getByText(/Intereses/).first()).toBeVisible();
  },
  'mail-statement': async page => {
    await constructoraSol(page);
    await page.getByRole('button', { name: 'Más acciones' }).click();
    await expect(
      page.getByRole('menuitem', { name: 'Enviar estado de cuenta' }),
    ).toBeVisible();
  },
  'load-price-sheet': async page => {
    await page.goto('/es/wizards/import-customer-prices');
    await button(page, 'Hoja de precios');
  },
  'sell-at-the-counter': async page => {
    await page.goto('/es/sales/counter-sale');
    await expect(page.getByRole('combobox', { name: 'Producto' })).toBeVisible({
      timeout: 20_000,
    });
  },
  'dispatch-with-a-guide': page => screen(page, 'fulfilment/shipping-order'),
  'decline-return': page => screen(page, 'order/return-request'),
  'own-prices': async page => {
    await screen(page, 'sales/customer');
    await page
      .getByRole('main')
      .getByText('Katherine Johnson', { exact: true })
      .first()
      .click();
    await button(page, 'Definir precios');
  },
  'see-who-went-in': page => screen(page, 'crossings'),
  'define-a-role': async (page, vendor) => {
    await page.goto(`/es/team/roles/role-${vendor.organizationId}-cashier`);
    await button(page, 'Definir permisos');
  },
  'take-back-at-the-counter': async (page, vendor) => {
    await openOrder(page, `${vendor.slug}-delivered`);
    await button(page, 'Registrar devolución');
  },
};

/** The lab's operator (#839): the platform's own steps open the demo. */
const OPERATOR = 'ada@example.com';

/** What the operator finds at each operator step. */
const OPERATOR_ACTIONS: Readonly<Record<string, Action>> = {
  'open-a-shop': async page => {
    await screen(page, 'organizations');
    await expect(
      page.getByRole('link', { name: 'Abrir tienda', exact: true }).first(),
    ).toBeVisible({ timeout: 20_000 });
  },
  'go-into-a-shop': async (page, vendor) => {
    await page.goto(`/es/organizations/${vendor.organizationId}`);
    await expect(
      page.getByRole('heading', { name: 'Entrar a esta tienda' }),
    ).toBeVisible({ timeout: 20_000 });
  },
};

test.afterAll(closeStage);

for (const vendor of SEEDED_VENDORS) {
  const steps = DEMO_SCRIPTS[vendor.vertical].filter(
    (step: DemoStep) => step.persona === 'operator',
  );
  if (steps.length === 0) continue;

  test.describe(`${vendor.vertical}, as ${OPERATOR}`, () => {
    test.beforeEach(async ({ context }) => {
      await seedSession(context, { identifier: OPERATOR });
    });

    for (const step of steps)
      test(step.key, async ({ page }) => {
        const action = OPERATOR_ACTIONS[step.key];
        expect(
          action,
          `no walk for the scripted step '${step.key}'`,
        ).toBeDefined();
        await (action as Action)(page, vendor);
      });
  });
}

/** What a member of staff finds at each of their steps (ADR 0098). */
const STAFF_ACTIONS: Readonly<Record<string, Action>> = {
  'cashier-sells': async page => {
    await page.goto('/es/sales/counter-sale');
    await expect(page.getByRole('combobox', { name: 'Producto' })).toBeVisible({
      timeout: 20_000,
    });
    // The Cajero role reads prices and never sets one: the service refuses
    // her save, whatever the screen shows, and the lab is left as it was.
    const listed = await page.request.get(
      '/api/admin/product-offering-price?page=1&pageSize=1',
    );
    expect(listed.ok()).toBe(true);
    const body = (await listed.json()) as {
      data: { items: Record<string, unknown>[] };
    };
    const price = body.data.items[0];
    expect(price, 'a seeded price to try').toBeDefined();
    const save = await page.request.put(
      `/api/admin/product-offering-price/${String(price?.['id'])}`,
      { data: { data: price } },
    );
    expect(save.status()).toBe(403);
  },
};

for (const vendor of SEEDED_VENDORS) {
  const steps = DEMO_SCRIPTS[vendor.vertical].filter(
    (step: DemoStep) => step.persona === 'staff',
  );
  if (steps.length === 0) continue;

  test.describe(`${vendor.vertical}, as ${SEEDED_STAFF.email}`, () => {
    test.beforeEach(async ({ context }) => {
      await seedSession(context, { identifier: SEEDED_STAFF.email });
    });

    for (const step of steps)
      test(step.key, async ({ page }) => {
        const action = STAFF_ACTIONS[step.key];
        expect(
          action,
          `no walk for the scripted step '${step.key}'`,
        ).toBeDefined();
        await (action as Action)(page, vendor);
      });
  });
}

for (const vendor of SEEDED_VENDORS) {
  const steps = DEMO_SCRIPTS[vendor.vertical].filter(
    (step: DemoStep) => step.persona === 'vendor',
  );

  test.describe(`${vendor.vertical}, as ${ADMIN[vendor.vertical]}`, () => {
    test.beforeEach(async ({ context }) => {
      await seedSession(context, { identifier: ADMIN[vendor.vertical] });
    });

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
