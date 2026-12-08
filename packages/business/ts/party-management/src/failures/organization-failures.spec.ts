import { describe, expect, it } from 'vitest';

import {
  InvalidFiscalIdentity,
  InvalidOnboarding,
  InviteeHoldsAnotherRole,
  OrganizationNotTransitionable,
  SlugTaken,
  UnknownModule,
} from './organization-failures.js';

describe('the organization failures', () => {
  it.each([
    [
      new InvalidFiscalIdentity({ field: 'taxId' }),
      'invalidFiscalIdentity',
      "the fiscal identity's taxId is not valid",
    ],
    [
      new SlugTaken({ slug: 'el-clavo' }),
      'slugTaken',
      'another organization is already "el-clavo"',
    ],
    [
      new InvalidOnboarding({ field: 'reason' }),
      'invalidOnboarding',
      "the onboarding's reason is not valid",
    ],
    [
      new UnknownModule({ domain: 'catalog-reference' }),
      'unknownModule',
      '"catalog-reference" is not a module a shop can have',
    ],
    [
      new OrganizationNotTransitionable({
        organizationId: 'org-1',
        standing: 'suspended',
        transition: 'suspend',
      }),
      'organizationNotTransitionable',
      'an organization that is suspended cannot suspend',
    ],
    [
      new InviteeHoldsAnotherRole({ role: 'buyer', wanted: 'admin' }),
      'inviteeHoldsAnotherRole',
      'this address already belongs to an account that is buyer, not admin',
    ],
  ])('%s answers its permanent code and says why', (failure, code, message) => {
    expect(failure.code).toBe(code);
    expect(failure.message).toBe(message);
  });
});
