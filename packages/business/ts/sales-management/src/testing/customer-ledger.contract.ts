import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { CustomerLedger } from '../ports/customer-ledger';

/** Two organizations every subject must keep apart. */
export const CUSTOMER_CONTRACT_ORGANIZATIONS = ['org-a', 'org-b'] as const;

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flip(effect));

const charge = (orderId: string, amount: number, customerId = 'c-1') => ({
  customerId,
  orderId,
  orderNumber: `N-${orderId}`,
  amount,
  currency: 'GTQ',
});

/**
 * What every {@link CustomerLedger} must guarantee, observed through the port
 * alone (ADR 0063, ADR 0088 §3): a charge is taken only within the limit, the
 * balance is the sum of the movements, a command answers its redelivery with
 * the first decision, a reversal happens once, a payment never
 * exceeds what is owed, and two organizations never see each other's books.
 *
 * Concurrent charges are not asserted here: a fake driver's transactions are
 * atomic rather than isolated, so a race proven against one proves nothing.
 * The live burst in fleet-e2e proves it against Mongo.
 */
export const describeCustomerLedgerContract = (
  name: string,
  make: () => CustomerLedger | Promise<CustomerLedger>,
) => {
  describe(`${name} honours the CustomerLedger contract`, () => {
    it('has no account until a limit is set, and opens it in that currency', async () => {
      const ledger = await make();
      expect(await run(ledger.account('org-a', 'c-1'))).toBeUndefined();

      const account = await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));

      expect(account).toMatchObject({
        id: 'c-1',
        balance: 0,
        creditLimit: 10_000,
        currency: 'GTQ',
      });
    });

    it('charges within the limit, and refuses what would pass it', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));

      const charged = await run(
        ledger.charge('org-a', charge('o-1', 6_000), 'k-1'),
      );
      const refused = await refusal(
        ledger.charge('org-a', charge('o-2', 5_000), 'k-2'),
      );
      const rest = await run(
        ledger.charge('org-a', charge('o-3', 4_000), 'k-3'),
      );

      expect(charged).toMatchObject({
        _tag: 'recorded',
        movement: { kind: 'charge', amount: 6_000, orderId: 'o-1' },
      });
      expect(refused).toMatchObject({
        _tag: 'CreditLimitExceeded',
        code: 'creditLimitExceeded',
        requested: 5_000,
        available: 4_000,
      });
      expect(rest._tag).toBe('recorded');
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 10_000,
      });
    });

    it('refuses any charge to a customer with no account', async () => {
      const ledger = await make();

      expect(
        await refusal(ledger.charge('org-a', charge('o-1', 1), 'k-1')),
      ).toMatchObject({ code: 'creditLimitExceeded', available: 0 });
    });

    it('refuses a movement in another currency than the account', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));

      expect(
        await refusal(
          ledger.charge(
            'org-a',
            { ...charge('o-1', 1), currency: 'USD' },
            'k-1',
          ),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
      expect(
        await refusal(ledger.setLimit('org-a', 'c-1', 1, 'USD')),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
      expect(
        await refusal(
          ledger.pay(
            'org-a',
            { customerId: 'c-1', amount: 1, currency: 'USD' },
            undefined,
          ),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
    });

    it('answers a repeated command with the first charge, and moves the balance once', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));

      const first = await run(
        ledger.charge('org-a', charge('o-1', 3_000), 'k-1'),
      );
      const again = await run(
        ledger.charge('org-a', charge('o-1', 3_000), 'k-1'),
      );

      expect(again).toMatchObject({
        _tag: 'replayed',
        movement: { id: first.movement.id },
      });
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 3_000,
      });
    });

    it('reverses a charge once, and answers not-charged after', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      const { movement } = await run(
        ledger.charge('org-a', charge('o-1', 3_000), 'k-1'),
      );

      expect(
        await run(ledger.reverseCharge('org-a', String(movement.id))),
      ).toBe('reversed');
      expect(
        await run(ledger.reverseCharge('org-a', String(movement.id))),
      ).toBe('not-charged');
      expect(await run(ledger.reverseCharge('org-a', 'never'))).toBe(
        'not-charged',
      );
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 0,
      });
      const kinds = (await run(ledger.movements('org-a', 'c-1'))).map(line => [
        line.kind,
        line.amount,
      ]);
      expect(kinds).toEqual([
        ['charge', 3_000],
        ['charge-reversal', -3_000],
      ]);
    });

    it('takes a payment up to what is owed, and refuses one past it', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 4_000), 'k-1'));

      const refused = await refusal(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 4_001, currency: 'GTQ' },
          'p-1',
        ),
      );
      const paid = await run(
        ledger.pay(
          'org-a',
          {
            customerId: 'c-1',
            amount: 1_500,
            currency: 'GTQ',
            reference: 'REC-9',
          },
          'p-2',
        ),
      );
      const again = await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 1_500, currency: 'GTQ' },
          'p-2',
        ),
      );

      expect(refused).toMatchObject({
        code: 'paymentExceedsBalance',
        balance: 4_000,
      });
      expect(paid).toMatchObject({
        _tag: 'recorded',
        movement: { kind: 'payment', amount: -1_500, reference: 'REC-9' },
      });
      expect(again._tag).toBe('replayed');
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 2_500,
      });
      expect(
        await refusal(
          ledger.pay(
            'org-a',
            { customerId: 'c-9', amount: 1, currency: 'GTQ' },
            undefined,
          ),
        ),
      ).toMatchObject({ code: 'paymentExceedsBalance', balance: 0 });
    });

    it('lists one customer’s movements oldest first', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.setLimit('org-a', 'c-2', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 1_000), 'k-1'));
      await run(ledger.charge('org-a', charge('o-2', 2_000, 'c-2'), 'k-2'));
      await run(ledger.charge('org-a', charge('o-3', 3_000), 'k-3'));

      const lines = await run(ledger.movements('org-a', 'c-1'));

      expect(lines.map(line => line.orderId)).toEqual(['o-1', 'o-3']);
    });

    it('keeps two organizations’ books apart', async () => {
      const ledger = await make();
      const [a, b] = CUSTOMER_CONTRACT_ORGANIZATIONS;
      await run(ledger.setLimit(a, 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge(a, charge('o-1', 1_000), 'k-1'));

      expect(await run(ledger.account(b, 'c-1'))).toBeUndefined();
      expect(await run(ledger.movements(b, 'c-1'))).toEqual([]);
    });
  });
};
