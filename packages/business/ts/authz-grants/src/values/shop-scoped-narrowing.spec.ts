import { dryRun } from '@entifix/business';
import { verifiedContext } from '@entifix/business/verified';
import type { Entity } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { shopScopedNarrowing } from './shop-scoped-narrowing.js';

type Owned = Entity & { readonly vendorId: string };

const rules = shopScopedNarrowing<Owned>('vendorId');

const narrowingOf = (facts: {
  partyRole?: string;
  organizationId?: string;
}) => {
  const context = verifiedContext({
    entitlements: [],
    roles: [],
    flags: [],
    config: {},
    ...facts,
  });
  const chosen = dryRun(rules, context);
  return chosen === undefined
    ? 'nothing'
    : rules[chosen.rule]?.variant.impl(context);
};

const shop = (organizationId: string) => ({
  operator: 'and',
  values: [{ property: 'vendorId', operator: 'eq', value: organizationId }],
});

describe('shopScopedNarrowing', () => {
  it('lets an operator outside any shop read every shop', () => {
    expect(narrowingOf({ partyRole: 'operator' })).toBe('unscoped');
  });

  it('keeps a shop’s staff, and an operator inside it, to that shop, by the named member', () => {
    expect(
      narrowingOf({ partyRole: 'vendor', organizationId: 'org-1' }),
    ).toEqual(shop('org-1'));
    expect(
      narrowingOf({ partyRole: 'operator', organizationId: 'org-2' }),
    ).toEqual(shop('org-2'));
  });

  it('leaves anybody else with nothing', () => {
    expect(narrowingOf({ partyRole: 'buyer' })).toBe('nothing');
    expect(narrowingOf({ partyRole: 'vendor' })).toBe('nothing');
  });
});
