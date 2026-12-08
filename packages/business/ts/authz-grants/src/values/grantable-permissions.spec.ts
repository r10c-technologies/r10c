import { describe, expect, it } from 'vitest';

import {
  GRANTABLE_PERMISSIONS,
  permissionDomain,
  ungrantablePermissions,
} from './grantable-permissions.js';
import { MODULES } from './modules.js';
import { ROLE_PERMISSIONS } from './role-permissions.js';

describe('GRANTABLE_PERMISSIONS', () => {
  it('offers only what a shop admin holds, within the provisionable modules', () => {
    const modules = new Set(MODULES.map(module => module.domain));
    for (const permission of GRANTABLE_PERMISSIONS) {
      expect(ROLE_PERMISSIONS.admin).toContain(permission);
      expect(modules.has(permissionDomain(permission))).toBe(true);
    }
    expect(GRANTABLE_PERMISSIONS).toContain(
      'sales-management:sales-channel:sell',
    );
  });

  it('never offers a shop’s own administration or the platform vocabulary', () => {
    expect(
      ungrantablePermissions([
        'authn:user-identity:write',
        'party-management:organization:set-fiscal-identity',
        'access-management:entitlement:read',
        'catalog-reference:*:read',
        'payment-management:payment:read',
        'stock-management:stock-item:read',
      ]),
    ).toEqual([
      'authn:user-identity:write',
      'party-management:organization:set-fiscal-identity',
      'access-management:entitlement:read',
      'catalog-reference:*:read',
      'payment-management:payment:read',
    ]);
  });
});
