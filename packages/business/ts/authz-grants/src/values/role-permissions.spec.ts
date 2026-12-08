import { permissionMatches } from '@entifix/authz';
import { describe, expect, it } from 'vitest';

import {
  BUYER_ROLE,
  canAssignRole,
  DEFAULT_ROLE,
  isBuyerSession,
  mayHoldShopRoles,
  Roles,
} from './role-ladder.js';
import {
  AUTHN_DOMAIN,
  CATALOG_DOMAIN,
  CATALOG_REFERENCE_DOMAIN,
  ORDER_DOMAIN,
  ROLE_PERMISSIONS,
  SALES_DOMAIN,
} from './role-permissions.js';

describe('ROLE_PERMISSIONS', () => {
  it('grants every role a table entry', () => {
    for (const role of Roles) {
      expect(ROLE_PERMISSIONS[role].length).toBeGreaterThan(0);
    }
  });

  it('gives staff self-service and the public vocabulary, and no shop work', () => {
    const granted = ROLE_PERMISSIONS.staff;
    for (const work of [
      `${CATALOG_DOMAIN}:product-offering:read`,
      `${SALES_DOMAIN}:sales-channel:sell`,
      `${ORDER_DOMAIN}:product-order:read`,
    ] as const)
      expect(granted.some(each => permissionMatches(each, work))).toBe(false);
    expect(
      granted.some(each =>
        permissionMatches(
          each,
          `${CATALOG_REFERENCE_DOMAIN}:product-brand:read`,
        ),
      ),
    ).toBe(true);
  });

  it('gives a plain user catalog reads but no user management', () => {
    const granted = ROLE_PERMISSIONS.user;
    expect(
      granted.some(permission =>
        permissionMatches(permission, `${CATALOG_DOMAIN}:product:read`),
      ),
    ).toBe(true);
    expect(
      granted.some(permission =>
        permissionMatches(permission, `${AUTHN_DOMAIN}:user-identity:read`),
      ),
    ).toBe(false);
  });

  it('gives an admin catalog writes and user management', () => {
    const granted = ROLE_PERMISSIONS.admin;
    expect(
      granted.some(permission =>
        permissionMatches(
          permission,
          `${CATALOG_DOMAIN}:product-specification:write`,
        ),
      ),
    ).toBe(true);
    // Named per entity: a catalog import is written by its verb alone, so no
    // grant offers a Save or a Delete its routes do not serve (ADR 0084).
    expect(
      granted.some(permission =>
        permissionMatches(permission, `${CATALOG_DOMAIN}:catalog-import:write`),
      ),
    ).toBe(false);
    // The same for a customer import and an account, which a verb and the
    // ledger write; and a customer is never deleted (ADR 0088).
    for (const denied of [
      `${SALES_DOMAIN}:customer-import:write`,
      `${SALES_DOMAIN}:customer-account:write`,
      `${SALES_DOMAIN}:account-movement:write`,
      `${SALES_DOMAIN}:customer:delete`,
    ] as const)
      expect(
        granted.some(permission => permissionMatches(permission, denied)),
      ).toBe(false);
    expect(
      granted.some(permission =>
        permissionMatches(permission, `${SALES_DOMAIN}:customer:write`),
      ),
    ).toBe(true);
    expect(
      granted.some(permission =>
        permissionMatches(permission, `${AUTHN_DOMAIN}:user-identity:write`),
      ),
    ).toBe(true);
  });

  // ADR 0024: a `SalesChannel` is tenant-plane and belongs to the one
  // organization whose handle the request resolved to, so an admin writing one
  // can reach nobody else's data. That is the whole difference from
  // `catalog-reference` below, which looks similar and is granted differently.
  it('lets an admin author their own selling channels, unlike the platform\n    vocabulary they may only read', () => {
    const granted = ROLE_PERMISSIONS.admin;

    for (const action of ['read', 'write', 'delete'] as const) {
      expect(
        granted.some(permission =>
          permissionMatches(
            permission,
            `${SALES_DOMAIN}:sales-channel:${action}`,
          ),
        ),
      ).toBe(true);
    }
  });

  it('lets a plain user see which counters exist but never author one', () => {
    const granted = ROLE_PERMISSIONS.user;

    expect(
      granted.some(permission =>
        permissionMatches(permission, `${SALES_DOMAIN}:sales-channel:read`),
      ),
    ).toBe(true);

    for (const action of ['write', 'delete'] as const) {
      expect(
        granted.some(permission =>
          permissionMatches(
            permission,
            `${SALES_DOMAIN}:sales-channel:${action}`,
          ),
        ),
      ).toBe(false);
    }
  });

  // ADR 0022 decision 1: `catalog-reference` is operator-owned. A tenant role
  // that could write it would let one vendor rewrite the browse tree every
  // other vendor is classified into — a privilege escalation, not a
  // convenience. Reads are granted because marketplace-service serves them to
  // anonymous traffic anyway, and the nav has to name the same permission its
  // destination checks.
  it('lets a non-operator read the platform vocabulary but never author it', () => {
    for (const role of ['user', 'admin'] as const) {
      const granted = ROLE_PERMISSIONS[role];

      expect(
        granted.some(permission =>
          permissionMatches(
            permission,
            `${CATALOG_REFERENCE_DOMAIN}:product-brand:read`,
          ),
        ),
      ).toBe(true);

      for (const action of ['write', 'delete'] as const) {
        expect(
          granted.some(permission =>
            permissionMatches(
              permission,
              `${CATALOG_REFERENCE_DOMAIN}:product-brand:${action}`,
            ),
          ),
        ).toBe(false);
      }
    }
  });

  it('gives a super-admin the unrestricted wildcard', () => {
    expect(ROLE_PERMISSIONS['super-admin']).toContain('*:*:*');
  });

  /**
   * The wildcard already covers them, and they are written out anyway.
   *
   * `*:*:*` is the catch-all for capabilities that do not exist yet, not a
   * substitute for naming a verb that does — and `@r10c/slices` asserts every
   * declared verb appears in some grant, a check a wildcard would satisfy
   * vacuously for precisely the verbs only the operator holds.
   */
  it('still names the operator-only verbs it declares', () => {
    expect(ROLE_PERMISSIONS['super-admin']).toEqual(
      expect.arrayContaining([
        `${CATALOG_REFERENCE_DOMAIN}:*:retire`,
        `${CATALOG_REFERENCE_DOMAIN}:*:restore`,
      ]),
    );
  });

  /**
   * ADR 0026's recorded residual, and its reopen condition: measured, only
   * `super-admin` wildcards the **action** segment, so a newly declared verb
   * escalates to nobody. If any other role ever does, that decision reopens.
   */
  it('lets no other role wildcard the action segment', () => {
    for (const [role, grants] of Object.entries(ROLE_PERMISSIONS)) {
      if (role === 'super-admin') continue;
      for (const grant of grants) {
        expect(grant.split(':')[2], `${role} grants ${grant}`).not.toBe('*');
      }
    }
  });
});

// ADR 0093: a storefront session is a buyer's, and every grant it holds is
// over the buyer's own records. A wildcard read, a staff verb or a write here
// would hand a stranger who signed up at the shop the cashier's powers.
describe('the buyer role', () => {
  const granted = ROLE_PERMISSIONS.buyer;

  it('holds no wildcard read, no write and no staff verb', () => {
    for (const permission of granted) {
      const [, entityKey, action] = permission.split(':');
      if (entityKey === '*')
        expect(permission.startsWith(`${CATALOG_REFERENCE_DOMAIN}:`)).toBe(
          true,
        );
      expect(['write', 'delete', '*']).not.toContain(action);
    }
    for (const staff of [
      `${SALES_DOMAIN}:sales-channel:sell`,
      `${SALES_DOMAIN}:customer:record-payment`,
      `${SALES_DOMAIN}:customer:read`,
      `${ORDER_DOMAIN}:product-order:confirm-payment`,
      'stock-management:stock-item:read',
      'authn:user-identity:switch-organization',
    ] as const)
      expect(
        granted.some(permission => permissionMatches(permission, staff)),
      ).toBe(false);
  });

  it('is the lowest rung and never what a registration starts as', () => {
    expect(Roles[0]).toBe(BUYER_ROLE);
    expect(DEFAULT_ROLE).toBe('user');
    expect(canAssignRole(['admin'], BUYER_ROLE)).toBe(true);
  });

  it('is a buyer’s session only alone and for no organization', () => {
    expect(isBuyerSession({ roles: ['buyer'] })).toBe(true);
    // An office account with no membership yet is not a buyer.
    expect(isBuyerSession({ roles: ['user'] })).toBe(false);
    expect(isBuyerSession({ roles: ['buyer', 'admin'] })).toBe(false);
    expect(isBuyerSession({ roles: ['buyer'], organizationId: 'org-a' })).toBe(
      false,
    );
    expect(isBuyerSession({ roles: [] })).toBe(false);
  });

  it('looks up shop roles for a session acting for a shop as more than a buyer', () => {
    expect(
      mayHoldShopRoles({ roles: ['staff'], organizationId: 'org-a' }),
    ).toBe(true);
    expect(
      mayHoldShopRoles({ roles: ['buyer', 'admin'], organizationId: 'org-a' }),
    ).toBe(true);
    // An operator outside any shop, and a storefront buyer, hold none.
    expect(mayHoldShopRoles({ roles: ['super-admin'] })).toBe(false);
    expect(
      mayHoldShopRoles({ roles: ['buyer'], organizationId: 'org-a' }),
    ).toBe(false);
    expect(mayHoldShopRoles({ roles: [], organizationId: 'org-a' })).toBe(
      false,
    );
  });
});
