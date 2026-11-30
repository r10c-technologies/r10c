import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { makeInMemoryCustomerLedger } from './in-memory-customer-ledger.js';

describe('the in-memory ledger beyond the contract', () => {
  it('writes a charge with no order number, and a payment with no reference', async () => {
    const ledger = makeInMemoryCustomerLedger(() => new Date(0));
    const run = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.runPromise(effect);
    await run(ledger.setLimit('org', 'k', 100, 'GTQ'));
    const charged = await run(
      ledger.charge(
        'org',
        { customerId: 'k', orderId: 'o', amount: 50, currency: 'GTQ' },
        undefined,
      ),
    );
    expect(charged.movement.orderNumber).toBeUndefined();
    expect(
      await run(ledger.reverseCharge('org', String(charged.movement.id))),
    ).toBe('reversed');
    await run(
      ledger.charge(
        'org',
        { customerId: 'k', orderId: 'q', amount: 10, currency: 'GTQ' },
        undefined,
      ),
    );
    const paid = await run(
      ledger.pay(
        'org',
        { customerId: 'k', amount: 10, currency: 'GTQ' },
        undefined,
      ),
    );
    expect(paid.movement.reference).toBeUndefined();
  });
});
