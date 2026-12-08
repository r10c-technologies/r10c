import type { Permission } from '@entifix/authz';
import { Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import { Role } from '../entities/role/index.js';
import {
  checkedPermissions,
  memberGrants,
  namedRole,
  type RoleAuthor,
} from './role-grants.js';

const SELL = 'sales-management:sales-channel:sell';
const PRICE = 'product-configuration-management:product-offering-price:write';
const STOCK = 'stock-management:stock-movement:write';

const ADMIN: RoleAuthor = {
  organizationId: 'org-1',
  entitledDomains: ['sales-management', 'product-configuration-management'],
  holds: () => true,
};

const roleOf = (name: string, permissions: readonly string[]) => {
  const role = new Role('org-other', name);
  role.permissions = permissions as readonly Permission[];
  return role;
};

const failureOf = <A, E>(effect: Effect.Effect<A, E>) => {
  const exit = Effect.runSyncExit(effect);
  return Exit.isFailure(exit) ? exit.cause.reasons[0] : undefined;
};

describe('checkedPermissions', () => {
  it('stores what a role may grant, de-duplicated', () => {
    expect(
      Effect.runSync(checkedPermissions([SELL, ` ${SELL}`], ADMIN)),
    ).toEqual([SELL]);
  });

  it.each([
    ['a malformed permission', ['sell everything'], 'invalidRole'],
    [
      'a shop’s own administration',
      ['authn:user-identity:write'],
      'roleGrantsUngrantable',
    ],
    ['a module the shop lacks', [STOCK], 'roleGrantsUngrantable'],
  ])('refuses %s', (_label, permissions, code) => {
    expect(failureOf(checkedPermissions(permissions, ADMIN))).toMatchObject({
      _tag: 'Fail',
      error: { code },
    });
  });

  it('refuses what the author does not hold, naming it', () => {
    const author = { ...ADMIN, holds: (each: Permission) => each === SELL };
    expect(failureOf(checkedPermissions([SELL, PRICE], author))).toMatchObject({
      error: { code: 'roleGrantsAboveActor', permissions: [PRICE] },
    });
  });
});

describe('namedRole', () => {
  it('renames a role in the shop, leaving what it grants unjudged', () => {
    // A module the shop has since lost: a rename still saves.
    const role = Effect.runSync(
      namedRole(roleOf(' Bodega ', [STOCK]), 'org-1'),
    );
    expect(role).toMatchObject({
      organizationId: 'org-1',
      name: 'Bodega',
      permissions: [STOCK],
    });
  });

  it('refuses a blank name', () => {
    expect(failureOf(namedRole(roleOf('  ', []), 'org-1'))).toMatchObject({
      error: { code: 'invalidRole', field: 'name' },
    });
  });
});

describe('memberGrants', () => {
  it('joins a member’s roles, within what the shop is provisioned for today', () => {
    expect(
      memberGrants(
        [SELL, PRICE, SELL, STOCK, 'authn:user-identity:write'],
        ['sales-management', 'stock-management'],
      ),
    ).toEqual([SELL, STOCK]);
  });
});
