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

    it('takes a payment past what is owed, and holds the rest as credit', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 4_000), 'k-1'));

      const paid = await run(
        ledger.pay(
          'org-a',
          {
            customerId: 'c-1',
            amount: 1_500,
            currency: 'GTQ',
            reference: 'REC-9',
          },
          'p-1',
        ),
      );
      const again = await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 1_500, currency: 'GTQ' },
          'p-1',
        ),
      );
      await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 3_500, currency: 'GTQ' },
          'p-2',
        ),
      );

      expect(paid).toMatchObject({
        _tag: 'recorded',
        movement: { kind: 'payment', amount: -1_500, reference: 'REC-9' },
      });
      expect(again._tag).toBe('replayed');
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: -1_000,
        available: 11_000,
      });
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

    it('opens an account for a deposit made before any limit', async () => {
      const ledger = await make();

      await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 700, currency: 'GTQ' },
          'p-1',
        ),
      );

      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: -700,
        creditLimit: 0,
        currency: 'GTQ',
      });
    });

    it('draws held credit first, and still bounds what is owed by the limit', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 1_000, 'GTQ'));
      await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 2_000, currency: 'GTQ' },
          'p-1',
        ),
      );

      await run(ledger.charge('org-a', charge('o-1', 2_500), 'k-1'));
      const refused = await refusal(
        ledger.charge('org-a', charge('o-2', 501), 'k-2'),
      );

      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 500,
      });
      expect(refused).toMatchObject({
        code: 'creditLimitExceeded',
        available: 500,
      });
    });

    it('credits a return once, whatever the redelivery', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 1_000), 'k-1'));
      const credit = {
        customerId: 'c-1',
        orderId: 'o-1',
        orderNumber: 'R-1',
        returnId: 'ret-1',
        amount: 1_600,
        currency: 'GTQ',
      };

      const first = await run(ledger.credit('org-a', credit, 'r-1'));
      const redelivered = await run(ledger.credit('org-a', credit, 'r-1'));
      const otherCommand = await run(ledger.credit('org-a', credit, 'r-2'));

      expect(first).toMatchObject({
        _tag: 'recorded',
        movement: {
          kind: 'return-credit',
          amount: -1_600,
          orderId: 'o-1',
          orderNumber: 'R-1',
          reference: 'ret-1',
        },
      });
      expect(redelivered._tag).toBe('replayed');
      expect(otherCommand._tag).toBe('replayed');
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: -600,
      });
      expect(
        await refusal(
          ledger.credit(
            'org-a',
            { ...credit, returnId: 'ret-2', currency: 'USD' },
            'r-3',
          ),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
      await run(
        ledger.credit(
          'org-a',
          {
            customerId: 'c-2',
            orderId: 'o-9',
            returnId: 'ret-9',
            amount: 10,
            currency: 'GTQ',
          },
          undefined,
        ),
      );
      expect(await run(ledger.account('org-a', 'c-2'))).toMatchObject({
        balance: -10,
      });
    });

    it('pays held credit back, never past it', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 900, currency: 'GTQ' },
          'p-1',
        ),
      );

      const refused = await refusal(
        ledger.refundCredit(
          'org-a',
          { customerId: 'c-1', amount: 901, currency: 'GTQ' },
          'x-1',
        ),
      );
      const refunded = await run(
        ledger.refundCredit(
          'org-a',
          {
            customerId: 'c-1',
            amount: 600,
            currency: 'GTQ',
            reference: 'CAJA-2',
          },
          'x-2',
        ),
      );
      const again = await run(
        ledger.refundCredit(
          'org-a',
          { customerId: 'c-1', amount: 600, currency: 'GTQ' },
          'x-2',
        ),
      );

      expect(refused).toMatchObject({
        code: 'creditRefundExceedsCredit',
        credit: 900,
      });
      expect(refunded).toMatchObject({
        _tag: 'recorded',
        movement: { kind: 'credit-refund', amount: 600, reference: 'CAJA-2' },
      });
      expect(again._tag).toBe('replayed');
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: -300,
      });
      expect(
        await refusal(
          ledger.refundCredit(
            'org-a',
            { customerId: 'c-9', amount: 1, currency: 'GTQ' },
            undefined,
          ),
        ),
      ).toMatchObject({ code: 'creditRefundExceedsCredit', credit: 0 });
      expect(
        await refusal(
          ledger.refundCredit(
            'org-a',
            { customerId: 'c-1', amount: 1, currency: 'USD' },
            undefined,
          ),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
    });

    it('lets one of two tills give the same credit back', async () => {
      const ledger = await make();
      await run(
        ledger.pay(
          'org-a',
          { customerId: 'c-1', amount: 500, currency: 'GTQ' },
          'p-1',
        ),
      );
      const give = (till: string) =>
        ledger.refundCredit(
          'org-a',
          { customerId: 'c-1', amount: 500, currency: 'GTQ' },
          `x-${till}`,
        );

      expect((await run(give('a')))._tag).toBe('recorded');
      expect(await refusal(give('b'))).toMatchObject({
        code: 'creditRefundExceedsCredit',
        credit: 0,
      });
      expect((await run(ledger.account('org-a', 'c-1')))?.balance).toBe(0);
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

    it('posts a month’s interest once, dated at its close', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 4_000), 'k-1'));
      const interest = {
        customerId: 'c-1',
        period: '2026-10',
        amount: 60,
        currency: 'GTQ',
        at: new Date('2026-11-01T00:00:00.000Z'),
      };

      const first = await run(ledger.postInterest('org-a', interest));
      const again = await run(ledger.postInterest('org-a', interest));

      expect(first).toMatchObject({
        _tag: 'recorded',
        movement: {
          id: 'c-1:interest:2026-10',
          kind: 'interest',
          amount: 60,
          reference: '2026-10',
        },
      });
      expect(first.movement.recordedAt.toISOString()).toBe(
        '2026-11-01T00:00:00.000Z',
      );
      expect(again).toMatchObject({
        _tag: 'replayed',
        movement: { id: 'c-1:interest:2026-10' },
      });
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 4_060,
        interestOpen: 60,
      });
      expect(
        await refusal(
          ledger.postInterest('org-a', {
            ...interest,
            period: '2026-11',
            currency: 'USD',
          }),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch' });
      expect(
        await refusal(
          ledger.postInterest('org-a', { ...interest, customerId: 'c-9' }),
        ),
      ).toMatchObject({ code: 'accountCurrencyMismatch', account: '' });
    });

    it('waives interest, never past what is still charged', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      await run(ledger.charge('org-a', charge('o-1', 4_000), 'k-1'));
      await run(
        ledger.postInterest('org-a', {
          customerId: 'c-1',
          period: '2026-10',
          amount: 60,
          currency: 'GTQ',
          at: new Date('2026-11-01T00:00:00.000Z'),
        }),
      );
      const waive = (amount: number, key: string) =>
        ledger.waiveInterest(
          'org-a',
          { customerId: 'c-1', amount, currency: 'GTQ', reference: 'goodwill' },
          key,
        );

      const first = await run(waive(40, 'w-1'));
      const redelivered = await run(waive(40, 'w-1'));
      const past = await refusal(waive(30, 'w-2'));
      const otherCurrency = await refusal(
        ledger.waiveInterest(
          'org-a',
          { customerId: 'c-1', amount: 1, currency: 'USD' },
          'w-3',
        ),
      );

      expect(first).toMatchObject({
        _tag: 'recorded',
        movement: {
          kind: 'interest-waiver',
          amount: -40,
          reference: 'goodwill',
        },
      });
      expect(redelivered._tag).toBe('replayed');
      expect(past).toMatchObject({
        code: 'interestWaiverExceedsInterest',
        interest: 20,
      });
      expect(otherCurrency).toMatchObject({ code: 'accountCurrencyMismatch' });
      expect(await run(ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 4_020,
        interestOpen: 20,
      });
      expect(
        await refusal(
          ledger.waiveInterest(
            'org-a',
            { customerId: 'c-9', amount: 1, currency: 'GTQ' },
            undefined,
          ),
        ),
      ).toMatchObject({ code: 'interestWaiverExceedsInterest', interest: 0 });
      const rest = await run(
        ledger.waiveInterest(
          'org-a',
          { customerId: 'c-1', amount: 20, currency: 'GTQ' },
          undefined,
        ),
      );
      expect(rest.movement.reference).toBeUndefined();
      expect((await run(ledger.account('org-a', 'c-1')))?.interestOpen).toBe(0);
    });

    it('lets one of two senders claim a reminder', async () => {
      const ledger = await make();
      await run(ledger.setLimit('org-a', 'c-1', 10_000, 'GTQ'));
      const at = new Date('2026-12-01T12:00:00.000Z');
      const later = new Date('2026-12-08T12:00:00.000Z');

      const won = await run(
        ledger.claimReminder('org-a', 'c-1', undefined, at),
      );
      const lost = await run(
        ledger.claimReminder('org-a', 'c-1', undefined, at),
      );
      const next = await run(ledger.claimReminder('org-a', 'c-1', at, later));
      const none = await run(
        ledger.claimReminder('org-a', 'c-9', undefined, at),
      );

      expect([won, lost, next, none]).toEqual([true, false, true, false]);
      expect(
        (await run(ledger.account('org-a', 'c-1')))?.remindedAt?.toISOString(),
      ).toBe(later.toISOString());
    });

    it('lists every account that owes, across organizations', async () => {
      const ledger = await make();
      const [a, b] = CUSTOMER_CONTRACT_ORGANIZATIONS;
      await run(ledger.setLimit(a, 'c-1', 10_000, 'GTQ'));
      await run(ledger.setLimit(a, 'c-2', 10_000, 'GTQ'));
      await run(ledger.setLimit(b, 'c-3', 10_000, 'GTQ'));
      await run(ledger.charge(a, charge('o-1', 1_000), 'k-1'));
      await run(ledger.charge(b, charge('o-2', 1_000, 'c-3'), 'k-2'));

      const owing = await run(ledger.owing());

      expect(
        [...owing].sort((x, y) => x.customerId.localeCompare(y.customerId)),
      ).toEqual([
        { organizationId: a, customerId: 'c-1' },
        { organizationId: b, customerId: 'c-3' },
      ]);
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
