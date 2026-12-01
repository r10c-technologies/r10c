import { permissionMatches } from '@entifix/authz';
import { describe, expect, it } from 'vitest';

import { Roles } from './role-ladder.js';
import {
  AUTHN_DOMAIN,
  CATALOG_DOMAIN,
  CATALOG_REFERENCE_DOMAIN,
  ROLE_PERMISSIONS,
  SALES_DOMAIN,
} from './role-permissions.js';

describe('ROLE_PERMISSIONS', () => {
  it('grants every role a table entry', () => {
    for (const role of Roles) {
      expect(ROLE_PERMISSIONS[role].length).toBeGreaterThan(0);
    }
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
