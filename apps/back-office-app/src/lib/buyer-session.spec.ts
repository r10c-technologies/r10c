import { describe, expect, it } from 'vitest';

import { isBuyerOnly } from './buyer-session';

describe('isBuyerOnly', () => {
  it('is a session holding only the buyer role, acting for no organization', () => {
    expect(
      isBuyerOnly({
        roles: ['buyer'],
        entitlements: [],
        partyRole: 'customer',
      }),
    ).toBe(true);
  });

  it('is never an office account, with a membership or without one', () => {
    // Self-registered, no membership yet: the same fallback party role.
    expect(
      isBuyerOnly({ roles: ['user'], entitlements: [], partyRole: 'customer' }),
    ).toBe(false);
    expect(
      isBuyerOnly({
        roles: ['buyer'],
        entitlements: [],
        partyRole: 'customer',
        organizationId: 'org-a',
      }),
    ).toBe(false);
    expect(isBuyerOnly({ roles: ['buyer', 'admin'], entitlements: [] })).toBe(
      false,
    );
    expect(isBuyerOnly({ roles: [], entitlements: [] })).toBe(false);
  });
});
