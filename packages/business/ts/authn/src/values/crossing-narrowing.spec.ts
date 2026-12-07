import { dryRun } from '@entifix/business';
import { verifiedContext } from '@entifix/business/verified';
import { describe, expect, it } from 'vitest';

import { crossingNarrowing } from './crossing-narrowing.js';

const rules = crossingNarrowing();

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
  values: [
    { property: 'organizationId', operator: 'eq', value: organizationId },
  ],
});

describe('crossingNarrowing', () => {
  it('shows the operator in their own scope every crossing', () => {
    expect(narrowingOf({ partyRole: 'operator' })).toBe('unscoped');
  });

  it('shows a shop’s admin, and an operator inside it, that shop’s crossings', () => {
    expect(
      narrowingOf({ partyRole: 'vendor', organizationId: 'org-1' }),
    ).toEqual(shop('org-1'));
    expect(
      narrowingOf({ partyRole: 'operator', organizationId: 'org-2' }),
    ).toEqual(shop('org-2'));
  });

  it('shows anybody else nothing', () => {
    expect(narrowingOf({ partyRole: 'customer' })).toBe('nothing');
    expect(narrowingOf({ partyRole: 'vendor' })).toBe('nothing');
  });
});
