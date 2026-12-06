import {
  CATALOG_DOMAIN,
  ORDER_DOMAIN,
  SALES_DOMAIN,
  SETTLEMENT_DOMAIN,
  SHIPPING_ORDER_DOMAIN,
  STOCK_DOMAIN,
} from './role-permissions.js';

/**
 * A module a shop can be provisioned for: one entitled domain, and the
 * deployment that serves it (ADR 0096).
 */
export interface Module {
  /** The `@entity({ domain })` value an organization's entitlement lists. */
  readonly domain: string;
  /** The deployment whose readiness is the module's status. */
  readonly deployment: string;
}

/**
 * Every module, in the order a shop reads them: what it sells, what it holds,
 * the orders it takes, its own counter, how it ships, and its terms with the
 * platform.
 *
 * ⚠️ **One list, read three ways.** auth-service seeds each vendor's
 * entitlement from it, the back office's Módulos screen lists it, and
 * `@r10c/slices` fails the build when a module's domain is not the one its
 * deployment's slice owns. A domain whose screens are entitlement-gated and is
 * missing here is a section no vendor can see — the failure the seed's note
 * once recorded by hand (ADR 0007).
 *
 * `catalog-reference` is not a module: nobody is provisioned for the
 * operator's own vocabulary (ADR 0022).
 */
export const MODULES: readonly Module[] = [
  { domain: CATALOG_DOMAIN, deployment: 'marketplace-admin-service' },
  { domain: STOCK_DOMAIN, deployment: 'stock-service' },
  { domain: ORDER_DOMAIN, deployment: 'order-service' },
  { domain: SALES_DOMAIN, deployment: 'sales-service' },
  { domain: SHIPPING_ORDER_DOMAIN, deployment: 'fulfilment-service' },
  { domain: SETTLEMENT_DOMAIN, deployment: 'settlement-service' },
];
