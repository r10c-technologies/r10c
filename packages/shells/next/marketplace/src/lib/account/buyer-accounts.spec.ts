import { describe, expect, it } from 'vitest';

import { accountWith, buyerSessionOf } from './buyer-accounts';

const sol = {
  vendorId: 'v-1',
  vendorName: 'Ferretería Sol',
  balance: 100,
  available: 4_900,
  currency: 'GTQ',
};

describe('the storefront buyer session (ADR 0093 §5)', () => {
  it('is a buyer only on a 200, with the accounts it named', () => {
    const session = buyerSessionOf('tok', 200, {
      links: [sol, { vendorId: 'v-2' }, null],
    });
    expect(session).toEqual({ signedIn: true, token: 'tok', accounts: [sol] });
    expect(buyerSessionOf('tok', 200, {})).toEqual({
      signedIn: true,
      token: 'tok',
      accounts: [],
    });
    expect(buyerSessionOf('tok', 200, null)).toMatchObject({ accounts: [] });
  });

  it('treats no token, a refusal and no answer as signed out', () => {
    for (const [token, status] of [
      [undefined, 200],
      ['tok', 401],
      ['tok', 403],
      ['tok', undefined],
    ] as const)
      expect(buyerSessionOf(token, status, null)).toEqual({ signedIn: false });
  });

  it('offers the account only with credit left on it', () => {
    const session = buyerSessionOf('tok', 200, {
      links: [sol, { ...sol, vendorId: 'v-3', available: 0 }],
    });
    expect(accountWith(session, 'v-1')).toEqual(sol);
    expect(accountWith(session, 'v-3')).toBeUndefined();
    expect(accountWith({ signedIn: false }, 'v-1')).toBeUndefined();
  });
});
