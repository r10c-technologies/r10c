import type { PolicyRequest } from '@entifix/authz';
import { describe, expect, it } from 'vitest';

import { makeFleetPolicyDecision } from './acting-policy.js';

const policy = makeFleetPolicyDecision();

const asking = (
  resource: PolicyRequest['resource'],
  action: string,
  mode?: string,
  roles: readonly string[] = ['super-admin'],
): PolicyRequest => ({
  subject:
    mode === undefined
      ? { roles }
      : { roles, acting: { id: 'c-1', mode, endsAt: 1_900_000_000 } },
  resource,
  action,
});

describe('makeFleetPolicyDecision', () => {
  it('is the grant table for an ordinary session', () => {
    expect(policy.decide(asking('stock-management:stock-item', 'write'))).toBe(
      true,
    );
    expect(
      policy.decide(
        asking('stock-management:stock-item', 'write', undefined, ['buyer']),
      ),
    ).toBe(false);
  });

  it('lets a read crossing read and leave, and nothing else', () => {
    expect(
      policy.decide(asking('stock-management:stock-item', 'read', 'read')),
    ).toBe(true);
    expect(policy.decide(asking('authn:crossing', 'end', 'read'))).toBe(true);
    expect(
      policy.decide(asking('stock-management:stock-item', 'write', 'read')),
    ).toBe(false);
    expect(
      policy.decide(
        asking('order-management:checkout-group', 'open-receipt', 'read'),
      ),
    ).toBe(false);
    expect(policy.decide(asking('authn:crossing', 'open', 'read'))).toBe(false);
  });

  it('still asks the grant table inside a read crossing', () => {
    expect(
      policy.decide(
        asking('stock-management:stock-item', 'read', 'read', ['buyer']),
      ),
    ).toBe(false);
  });

  it('is the grant table for an act crossing', () => {
    expect(
      policy.decide(asking('stock-management:stock-item', 'write', 'act')),
    ).toBe(true);
  });

  it('refuses everything for a mode it does not know', () => {
    expect(
      policy.decide(asking('stock-management:stock-item', 'read', 'admin')),
    ).toBe(false);
  });

  it('reads the table it is given', () => {
    const narrow = makeFleetPolicyDecision({
      buyer: [],
      staff: [],
      user: [],
      admin: [],
      'super-admin': ['spec:thing:read'],
    });
    expect(narrow.decide(asking('spec:thing', 'read', 'read'))).toBe(true);
    expect(narrow.decide(asking('stock-management:stock-item', 'read'))).toBe(
      false,
    );
  });
});
