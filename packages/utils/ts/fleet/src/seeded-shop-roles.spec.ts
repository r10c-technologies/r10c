import { describe, expect, it } from 'vitest';

import {
  SEEDED_SHOP_ROLES,
  SEEDED_STAFF,
  shopRoleId,
} from './seeded-shop-roles.js';

describe('the seeded shop roles (ADR 0098)', () => {
  it('names three roles, each granting something', () => {
    expect(Object.keys(SEEDED_SHOP_ROLES)).toEqual([
      'cashier',
      'warehouse',
      'catalog',
    ]);
    for (const role of Object.values(SEEDED_SHOP_ROLES))
      expect(role.permissions.length).toBeGreaterThan(0);
  });

  it('gives the seeded member of staff a role that sells and never prices', () => {
    const { permissions } = SEEDED_SHOP_ROLES[SEEDED_STAFF.role];
    expect(permissions).toContain('sales-management:sales-channel:sell');
    expect(
      permissions.filter(each => each.includes('product-offering-price')),
    ).toEqual([]);
  });

  it('names each seeded role by its shop and its key', () => {
    expect(shopRoleId('org-1', 'cashier')).toBe('role-org-1-cashier');
  });
});
