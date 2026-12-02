import { dryRun } from '@entifix/business';
import { verifiedContext } from '@entifix/business/verified';
import { describe, expect, it } from 'vitest';

import {
  checkoutGroupNarrowing,
  orderNarrowing,
  orderScopeFor,
  returnNarrowing,
  returnRequestNarrowing,
  type ScopedCaller,
} from './order-scope.js';

const principal = (overrides: Partial<ScopedCaller> = {}): ScopedCaller => ({
  ...overrides,
});

describe('the scope a principal reads orders in', () => {
  it('leaves an operator unscoped', () => {
    expect(orderScopeFor(principal({ partyRole: 'operator' }))).toEqual({
      kind: 'unscoped',
    });
  });

  it('scopes a vendor to the organization their session acts for', () => {
    const scope = orderScopeFor(
      principal({ partyRole: 'vendor', organizationId: 'org-1' }),
    );

    expect(scope).toEqual({ kind: 'vendor', organizationId: 'org-1' });
  });

  it('scopes everybody else to the party they are', () => {
    const scope = orderScopeFor(
      principal({ partyRole: 'customer', partyId: 'party-user-2' }),
    );

    expect(scope).toEqual({ kind: 'buyer', partyId: 'party-user-2' });
  });

  /**
   * ⚠️ The direction to be wrong in. A session whose own records cannot be
   * identified reads nothing; falling back to `unscoped` would turn a missing
   * claim into every buyer's receipts.
   */
  it('reads nothing for a vendor session with no organization', () => {
    expect(orderScopeFor(principal({ partyRole: 'vendor' }))).toEqual({
      kind: 'nothing',
    });
  });

  it('reads nothing for an account with no party', () => {
    expect(orderScopeFor(principal({ partyRole: 'customer' }))).toEqual({
      kind: 'nothing',
    });
  });

  it('reads nothing for a session predating the party claim', () => {
    // No `partyRole` at all — a token minted before it was carried. It falls to
    // the buyer branch, holds no party, and so sees nothing.
    expect(orderScopeFor(principal())).toEqual({ kind: 'nothing' });
  });
});

type Facts = {
  partyRole?: string;
  organizationId?: string;
  partyId?: string;
};

const contextOf = (facts: Facts) =>
  verifiedContext({
    entitlements: [],
    roles: [],
    flags: [],
    config: {},
    ...facts,
  });

const narrowingOf = (facts: Facts) => {
  const context = contextOf(facts);
  const chosen = dryRun(orderNarrowing, context);
  return chosen === undefined
    ? 'nothing'
    : orderNarrowing[chosen.rule]?.variant.impl(context);
};

const groupNarrowingOf = (facts: Facts) => {
  const context = contextOf(facts);
  const chosen = dryRun(checkoutGroupNarrowing, context);
  return chosen === undefined
    ? 'nothing'
    : checkoutGroupNarrowing[chosen.rule]?.variant.impl(context);
};

describe('the narrowing a caller reads orders under', () => {
  it('leaves platform staff unscoped', () => {
    expect(narrowingOf({ partyRole: 'operator' })).toBe('unscoped');
  });

  it('narrows a vendor to their own orders, by the order’s own vendor', () => {
    expect(
      narrowingOf({ partyRole: 'vendor', organizationId: 'org-2' }),
    ).toEqual({
      operator: 'and',
      values: [{ property: 'vendorId', operator: 'eq', value: 'org-2' }],
    });
  });

  it('narrows a buyer to the orders they placed', () => {
    expect(narrowingOf({ partyRole: 'customer', partyId: 'party-1' })).toEqual({
      operator: 'and',
      values: [{ property: 'buyerId', operator: 'eq', value: 'party-1' }],
    });
  });

  // A vendor session with no organization is not a buyer either.
  it('shows nothing to a caller no rule fits', () => {
    expect(narrowingOf({ partyRole: 'vendor', partyId: 'party-1' })).toBe(
      'nothing',
    );
    expect(narrowingOf({})).toBe('nothing');
  });
});

describe('the narrowing a caller reads checkout groups under', () => {
  it('leaves platform staff unscoped', () => {
    expect(groupNarrowingOf({ partyRole: 'operator' })).toBe('unscoped');
  });

  // A group is the buyer's receipt across sellers: a vendor reading one would
  // see their competitors' orders.
  it('shows a vendor nothing, even with an organization', () => {
    expect(
      groupNarrowingOf({ partyRole: 'vendor', organizationId: 'org-2' }),
    ).toBe('nothing');
  });

  it('narrows a buyer to the groups they placed', () => {
    expect(groupNarrowingOf({ partyRole: 'customer', partyId: 'p-1' })).toEqual(
      {
        operator: 'and',
        values: [{ property: 'buyerId', operator: 'eq', value: 'p-1' }],
      },
    );
  });

  it('shows nothing to a caller no rule fits', () => {
    expect(groupNarrowingOf({})).toBe('nothing');
  });
});

describe('the narrowing a caller reads returns under', () => {
  const returnNarrowingOf = (facts: Facts) => {
    const context = contextOf(facts);
    const chosen = dryRun(returnNarrowing, context);
    return chosen === undefined
      ? 'nothing'
      : returnNarrowing[chosen.rule]?.variant.impl(context);
  };

  it('leaves staff unscoped, narrows a vendor to their own, and shows a buyer nothing', () => {
    expect(returnNarrowingOf({ partyRole: 'operator' })).toBe('unscoped');
    expect(
      returnNarrowingOf({ partyRole: 'vendor', organizationId: 'org-1' }),
    ).toEqual({
      operator: 'and',
      values: [{ property: 'vendorId', operator: 'eq', value: 'org-1' }],
    });
    expect(returnNarrowingOf({ partyRole: 'vendor' })).toBe('nothing');
    expect(returnNarrowingOf({ partyId: 'party-1' })).toBe('nothing');
    expect(returnRequestNarrowing.map(rule => rule.variant.name)).toEqual([
      'operator',
      'vendor',
    ]);
  });
});
