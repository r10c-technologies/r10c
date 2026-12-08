import { describe, expect, it } from 'vitest';

import {
  InvalidRole,
  RoleGrantsAboveActor,
  RoleGrantsUngrantable,
  RoleInUse,
  UnknownRole,
} from './role-failures.js';

describe('the role failures', () => {
  it.each([
    [
      new InvalidRole({ field: 'name' }),
      'invalidRole',
      "the role's name is not valid",
    ],
    [
      new RoleGrantsUngrantable({ permissions: ['authn:user-identity:write'] }),
      'roleGrantsUngrantable',
      "a shop's role cannot grant authn:user-identity:write",
    ],
    [
      new RoleGrantsAboveActor({
        permissions: ['stock-management:stock-movement:write'],
      }),
      'roleGrantsAboveActor',
      'you cannot grant what you do not hold: stock-management:stock-movement:write',
    ],
    [
      new RoleInUse({ roleId: 'r-1', members: 1 }),
      'roleInUse',
      'the role is still assigned to 1 member',
    ],
    [
      new RoleInUse({ roleId: 'r-1', members: 3 }),
      'roleInUse',
      'the role is still assigned to 3 members',
    ],
    [
      new UnknownRole({ roleId: 'r-9' }),
      'unknownRole',
      '"r-9" is not one of this shop\'s roles',
    ],
  ])('%s answers its permanent code and says why', (failure, code, message) => {
    expect(failure.code).toBe(code);
    expect(failure.message).toBe(message);
  });
});
