import { type Permission, permissionMatches } from '@entifix/authz';
import { BUYER_ROLE, ROLE_PERMISSIONS } from '@r10c/business-ts-authz-grants';
import { SEEDED_SHOP_ROLES, SEEDED_STAFF } from '@r10c/utils-ts-fleet';

import type { World } from './resolve.js';
import type { Capability, CapabilityId, Vertical } from './types.js';

/**
 * Who clicks a step: Katherine at the storefront, the store's own admin
 * (Alan, Margaret or Hedy) in the back office (ADR 0095 §2), or Ada, the
 * platform's operator, who opens shops and goes into one to help (#839).
 */
export const PERSONAS = {
  buyer: BUYER_ROLE,
  vendor: 'admin',
  operator: 'super-admin',
  // A shop's member of staff (ADR 0098): their rung grants none of the
  // shop's work, so their reach is their rung's and their shop's role's.
  staff: 'staff',
} as const;
export type Persona = keyof typeof PERSONAS;

/**
 * What `demo:stage` leaves on a fresh lab for a step to start from, or
 * `live` for a step that starts from nothing the stage put there. Each is a
 * test name in `apps/fleet-e2e/src/demo/stage.stage.spec.ts`, and the docs
 * site describes it in its own copy — the register holds no prose (ADR 0080).
 */
export const MOMENTS = [
  'live',
  'customers-imported',
  'buyer-linked',
  'delivered',
  'overdue',
  'on-account',
  'measured',
  'adjusted',
  'returning',
  'rated',
] as const;
export type Moment = (typeof MOMENTS)[number];

/**
 * One click-path of the demo. A step cites the use case it shows; a buyer's
 * act on a receipt that holds no permission — asking to return, rating —
 * cites no use case and names only its storefront screen, because the
 * register is permission-shaped and a receipt's capability is not a
 * permission (ADR 0053).
 */
export interface DemoStep {
  /** Stable within its script: what the live walk keys its action by. */
  readonly key: string;
  readonly persona: Persona;
  readonly capability?: CapabilityId;
  /** One of the capability's screens, or a storefront screen when none. */
  readonly screen: string;
  readonly moment: Moment;
}

/**
 * The demo, per vertical, in the order it is shown (ADR 0095): what the docs
 * site renders as each vertical's script and what the live walk clicks
 * through, so the two cannot disagree and neither can drift from the code.
 */
export const DEMO_SCRIPTS: Readonly<Record<Vertical, readonly DemoStep[]>> = {
  // The platform opens the demo (#839): Ada onboards a shop, then goes into
  // the hardware store, read-only, to help Alan — who sees the visit in the
  // shop’s own access log. Shown once, on the first vertical.
  hardware: [
    {
      key: 'open-a-shop',
      persona: 'operator',
      capability: 'party-management:organization:onboard',
      screen: 'master:organization',
      moment: 'live',
    },
    {
      key: 'go-into-a-shop',
      persona: 'operator',
      capability: 'authn:crossing:open',
      screen: 'master:organization',
      moment: 'live',
    },
    // A shop staffs itself (ADR 0098): Alan says what the Cajero role may do,
    // and Mary, who holds it, sells at the till — and finds no price to change.
    {
      key: 'define-a-role',
      persona: 'vendor',
      capability: 'access-management:role:set-permissions',
      screen: 'master:role',
      moment: 'live',
    },
    {
      key: 'cashier-sells',
      persona: 'staff',
      capability: 'sales-management:sales-channel:sell',
      screen: 'wizard:counter-sale',
      moment: 'customers-imported',
    },
    {
      key: 'see-who-went-in',
      persona: 'vendor',
      capability: 'authn:crossing:read',
      screen: 'operation:crossing',
      moment: 'live',
    },
    {
      key: 'buy-by-the-metre',
      persona: 'buyer',
      capability: 'order-management:checkout-group:checkout',
      screen: 'storefront:cart',
      moment: 'live',
    },
    {
      key: 'my-account',
      persona: 'buyer',
      screen: 'storefront:account',
      moment: 'on-account',
    },
    {
      key: 'buy-on-account',
      persona: 'buyer',
      capability: 'order-management:checkout-group:checkout',
      screen: 'storefront:checkoutReview',
      moment: 'buyer-linked',
    },
    {
      key: 'ask-to-return',
      persona: 'buyer',
      screen: 'storefront:orderStatus',
      moment: 'delivered',
    },
    {
      key: 'accept-return-by-courier',
      persona: 'vendor',
      capability: 'order-management:return-request:accept',
      screen: 'operation:return-request',
      moment: 'returning',
    },
    {
      key: 'record-pickup',
      persona: 'vendor',
      capability: 'shipping-order-management:shipping-order:record-pickup',
      screen: 'operation:shipping-order',
      moment: 'returning',
    },
    {
      key: 'adjust-measured-cut',
      persona: 'vendor',
      capability: 'order-management:product-order:adjust-lines',
      screen: 'operation:product-order',
      moment: 'measured',
    },
    {
      key: 'accept-adjustment',
      persona: 'buyer',
      capability: 'order-management:product-order:adjustment',
      screen: 'storefront:orderStatus',
      moment: 'adjusted',
    },
    {
      key: 'overdue-statement',
      persona: 'vendor',
      capability: 'sales-management:account-movement:read',
      screen: 'master:customer',
      moment: 'overdue',
    },
    {
      key: 'mail-statement',
      persona: 'vendor',
      capability: 'sales-management:customer:send-statement',
      screen: 'master:customer',
      moment: 'overdue',
    },
    {
      key: 'load-price-sheet',
      persona: 'vendor',
      capability: 'sales-management:customer-import:import-prices',
      screen: 'wizard:customer-price-import',
      moment: 'customers-imported',
    },
    {
      key: 'sell-at-the-counter',
      persona: 'vendor',
      capability: 'sales-management:sales-channel:sell',
      screen: 'wizard:counter-sale',
      moment: 'customers-imported',
    },
    {
      key: 'see-ratings',
      persona: 'buyer',
      screen: 'storefront:offering',
      moment: 'rated',
    },
  ],
  'phone-accessories': [
    {
      key: 'filter-by-my-phone',
      persona: 'buyer',
      capability: 'marketplace-catalog:published-offering:filter-by-device',
      screen: 'storefront:category',
      moment: 'live',
    },
    {
      key: 'buy-on-account',
      persona: 'buyer',
      capability: 'order-management:checkout-group:checkout',
      screen: 'storefront:checkoutReview',
      moment: 'buyer-linked',
    },
    {
      key: 'dispatch-with-a-guide',
      persona: 'vendor',
      capability: 'shipping-order-management:shipping-order:record-guide',
      screen: 'operation:shipping-order',
      moment: 'live',
    },
    {
      key: 'ask-to-return',
      persona: 'buyer',
      screen: 'storefront:orderStatus',
      moment: 'delivered',
    },
    {
      key: 'decline-return',
      persona: 'vendor',
      capability: 'order-management:return-request:decline',
      screen: 'operation:return-request',
      moment: 'delivered',
    },
    {
      key: 'load-price-sheet',
      persona: 'vendor',
      capability: 'sales-management:customer-import:import-prices',
      screen: 'wizard:customer-price-import',
      moment: 'customers-imported',
    },
  ],
  'shoemaking-supplies': [
    {
      key: 'buy-by-the-yard',
      persona: 'buyer',
      capability: 'order-management:checkout-group:checkout',
      screen: 'storefront:cart',
      moment: 'live',
    },
    {
      key: 'my-account',
      persona: 'buyer',
      screen: 'storefront:account',
      moment: 'buyer-linked',
    },
    {
      key: 'own-prices',
      persona: 'vendor',
      capability: 'sales-management:customer:set-prices',
      screen: 'master:customer',
      moment: 'customers-imported',
    },
    {
      key: 'sell-at-the-counter',
      persona: 'vendor',
      capability: 'sales-management:sales-channel:sell',
      screen: 'wizard:counter-sale',
      moment: 'customers-imported',
    },
    {
      key: 'take-back-at-the-counter',
      persona: 'vendor',
      capability: 'order-management:product-order:return',
      screen: 'operation:product-order',
      moment: 'delivered',
    },
    {
      key: 'load-price-sheet',
      persona: 'vendor',
      capability: 'sales-management:customer-import:import-prices',
      screen: 'wizard:customer-price-import',
      moment: 'customers-imported',
    },
  ],
};

/** What a persona holds: their rung, and for staff the shop's role they are seeded with. */
const heldBy = (persona: Persona): readonly string[] => [
  ...(ROLE_PERMISSIONS[PERSONAS[persona] as keyof typeof ROLE_PERMISSIONS] ??
    []),
  ...(persona === 'staff'
    ? SEEDED_SHOP_ROLES[SEEDED_STAFF.role].permissions
    : []),
];

const grants = (persona: Persona, permission: string) =>
  heldBy(persona).some(grant =>
    permissionMatches(grant as Permission, permission as Permission),
  );

/**
 * Every way a script disagrees with the register and the code: a use case the
 * register lacks or has not implemented, a screen the use case is not shown
 * on, a screen nothing serves, a permission the persona's role is not granted
 * (a crossing is the flow's to hold, never a person's), a buyer step with no
 * use case off the storefront, and a key used twice in one script.
 */
export const demoScriptProblems = (
  scripts: Readonly<Record<string, readonly DemoStep[]>>,
  capabilities: readonly Capability[],
  world: Pick<World, 'screens' | 'crossing'>,
): string[] =>
  Object.entries(scripts).flatMap(([vertical, steps]) => {
    const keys = steps.map(step => step.key);
    return [
      ...keys
        .filter((key, at) => keys.indexOf(key) !== at)
        .map(key => `${vertical}: '${key}' is used twice`),
      ...steps.flatMap(step => {
        const at = `${vertical}/${step.key}`;
        const problems: string[] = [];
        if (!world.screens.has(step.screen))
          problems.push(`${at}: screen '${step.screen}' is served nowhere`);
        if (step.capability === undefined) {
          if (
            step.persona !== 'buyer' ||
            !step.screen.startsWith('storefront:')
          )
            problems.push(
              `${at}: only a buyer's storefront step may cite no use case`,
            );
          return problems;
        }
        const capability = capabilities.find(
          entry => entry.id === step.capability,
        );
        if (capability === undefined)
          return [
            ...problems,
            `${at}: '${step.capability}' is not in the register`,
          ];
        if (capability.status !== 'implemented')
          problems.push(`${at}: '${capability.id}' is ${capability.status}`);
        if (
          capability.verticals !== 'all' &&
          !capability.verticals.includes(vertical as Vertical)
        )
          problems.push(`${at}: '${capability.id}' is not this vertical's`);
        if (!capability.screens.includes(step.screen))
          problems.push(
            `${at}: '${capability.id}' is not shown on '${step.screen}'`,
          );
        for (const permission of capability.permissions)
          if (
            !world.crossing.has(permission) &&
            !grants(step.persona, permission)
          )
            problems.push(
              `${at}: the ${step.persona} is not granted '${permission}'`,
            );
        return problems;
      }),
    ];
  });
