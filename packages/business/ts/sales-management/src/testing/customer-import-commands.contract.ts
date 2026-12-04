import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { Customer } from '../entities/customer';
import { CustomerImport } from '../entities/customer-import';
import type { CustomerImportCommands } from '../ports/customer-import';
import type { CustomerLedger } from '../ports/customer-ledger';
import { agingOf } from '../values/aging';

/** What a subject hands the contract: the port, and how to read it back. */
export interface CustomerImportSubject {
  readonly commands: CustomerImportCommands;
  /** A ledger over the same store, to read an account and its lines. */
  readonly ledger: CustomerLedger;
  /** The customer as stored, or nothing. */
  readonly customer: (
    organizationId: string,
    customerId: string,
  ) => Promise<Customer | undefined>;
  /** Store a customer as a form save would, before an import names it. */
  readonly seed: (organizationId: string, customer: Customer) => Promise<void>;
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const newCustomer = (id: string, name: string, taxId?: string) => {
  const customer = new Customer(name);
  customer.id = id;
  if (taxId !== undefined) {
    customer.taxIdType = 'nit';
    customer.taxId = taxId;
  }
  return customer;
};

const DAY = 86_400_000;

/**
 * What every {@link CustomerImportCommands} must guarantee, observed through
 * the port and a ledger over the same store (ADR 0063, ADR 0088 §8): a row is
 * one unit claimed by its key, a repeated key answers what the first wrote, an
 * update is conditional on the revision read, an opening balance is only an
 * account's first line and is dated as given, and a record is written once.
 */
export const describeCustomerImportCommandsContract = (
  name: string,
  make: () => CustomerImportSubject | Promise<CustomerImportSubject>,
) => {
  describe(`${name} honours the CustomerImportCommands contract`, () => {
    it('creates a customer with its limit and an opening dated when it arose, once per key', async () => {
      const subject = await make();
      const arose = new Date(Date.now() - 75 * DAY);
      const row = {
        customer: newCustomer('c-1', 'Constructora Sol', '576937K'),
        change: 'create' as const,
        limit: { creditLimit: 500_000, currency: 'GTQ' },
        opening: { amount: 125_000, currency: 'GTQ', at: arose },
      };

      const first = await run(subject.commands.importRow('org-a', 'k:2', row));
      const again = await run(subject.commands.importRow('org-a', 'k:2', row));

      expect(first).toEqual({
        outcome: 'created',
        change: 'create',
        customerId: 'c-1',
      });
      expect(again).toEqual({
        outcome: 'replayed',
        change: 'create',
        customerId: 'c-1',
      });
      expect(await run(subject.commands.claimed('org-a', 'k:2'))).toEqual(
        again,
      );
      expect(await subject.customer('org-a', 'c-1')).toMatchObject({
        name: 'Constructora Sol',
        taxId: '576937K',
      });
      expect(await run(subject.ledger.account('org-a', 'c-1'))).toMatchObject({
        balance: 125_000,
        creditLimit: 500_000,
      });
      const movements = await run(subject.ledger.movements('org-a', 'c-1'));
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({ kind: 'opening', amount: 125_000 });
      expect(movements[0]?.recordedAt.getTime()).toBe(arose.getTime());
      expect(agingOf(movements, new Date()).days61to90).toBe(125_000);
    });

    it('opens the account with no limit when the row sets only an opening', async () => {
      const subject = await make();

      await run(
        subject.commands.importRow('org-a', 'k:3', {
          customer: newCustomer('c-2', 'Taller Luna'),
          change: 'create',
          opening: { amount: 9_000, currency: 'GTQ', at: new Date() },
        }),
      );

      expect(await run(subject.ledger.account('org-a', 'c-2'))).toMatchObject({
        balance: 9_000,
        creditLimit: 0,
        currency: 'GTQ',
      });
    });

    it('keeps one key per organization', async () => {
      const subject = await make();
      const row = (id: string) => ({
        customer: newCustomer(id, 'Ferretería Norte'),
        change: 'create' as const,
      });

      await run(subject.commands.importRow('org-a', 'k:2', row('c-a')));
      const other = await run(
        subject.commands.importRow('org-b', 'k:2', row('c-b')),
      );

      expect(other).toMatchObject({ outcome: 'created', customerId: 'c-b' });
      expect(await subject.customer('org-a', 'c-b')).toBeUndefined();
    });

    it('updates a customer at the revision read, keeping its prices and status', async () => {
      const subject = await make();
      const stored = newCustomer('c-3', 'Vidriería Azul', '576937K');
      stored.status = 'retired';
      stored.prices = [{ offeringId: 'o-1', amount: 100 }];
      await subject.seed('org-a', stored);
      const read = (await subject.customer('org-a', 'c-3')) as Customer;
      read.name = 'Vidriería Azul S.A.';
      read.email = 'ventas@example.com';
      read.status = 'active';
      read.prices = undefined;

      const outcome = await run(
        subject.commands.importRow('org-a', 'k:4', {
          customer: read,
          change: 'update',
        }),
      );

      expect(outcome).toMatchObject({ outcome: 'created', change: 'update' });
      const written = await subject.customer('org-a', 'c-3');
      expect(written).toMatchObject({
        name: 'Vidriería Azul S.A.',
        email: 'ventas@example.com',
        status: 'retired',
        prices: [{ offeringId: 'o-1', amount: 100 }],
      });
      expect(written?.revision).toBe((read.revision ?? 0) + 1);
    });

    it('writes nothing and claims nothing when the customer moved since it was read', async () => {
      const subject = await make();
      await subject.seed('org-a', newCustomer('c-4', 'Pinturas Sur'));
      const read = (await subject.customer('org-a', 'c-4')) as Customer;
      read.revision = (read.revision ?? 0) + 5;
      read.name = 'Pinturas del Sur';

      const outcome = await run(
        subject.commands.importRow('org-a', 'k:5', {
          customer: read,
          change: 'update',
        }),
      );

      expect(outcome).toBe('changed');
      expect(await run(subject.commands.claimed('org-a', 'k:5'))).toBe(
        undefined,
      );
      expect(await subject.customer('org-a', 'c-4')).toMatchObject({
        name: 'Pinturas Sur',
      });
    });

    it('refuses an opening on an account that has moved, writing nothing', async () => {
      const subject = await make();
      await subject.seed('org-a', newCustomer('c-5', 'Maderas Este'));
      await run(subject.ledger.setLimit('org-a', 'c-5', 10_000, 'GTQ'));
      await run(
        subject.ledger.charge(
          'org-a',
          {
            customerId: 'c-5',
            orderId: 'o-1',
            amount: 1_000,
            currency: 'GTQ',
          },
          'charge-1',
        ),
      );
      const read = (await subject.customer('org-a', 'c-5')) as Customer;
      read.phone = '5555-0303';

      const outcome = await run(
        subject.commands.importRow('org-a', 'k:6', {
          customer: read,
          change: 'update',
          opening: { amount: 4_000, currency: 'GTQ', at: new Date() },
        }),
      );

      expect(outcome).toBe('accountMoved');
      expect(await run(subject.commands.claimed('org-a', 'k:6'))).toBe(
        undefined,
      );
      expect(await run(subject.ledger.account('org-a', 'c-5'))).toMatchObject({
        balance: 1_000,
      });
      expect((await subject.customer('org-a', 'c-5'))?.phone).toBeUndefined();
    });

    it('refuses a limit in another currency than the account, writing nothing', async () => {
      const subject = await make();
      await subject.seed('org-a', newCustomer('c-6', 'Hierros Oeste'));
      await run(subject.ledger.setLimit('org-a', 'c-6', 10_000, 'GTQ'));
      const read = (await subject.customer('org-a', 'c-6')) as Customer;
      read.email = 'x@example.com';

      const outcome = await run(
        subject.commands.importRow('org-a', 'k:7', {
          customer: read,
          change: 'update',
          limit: { creditLimit: 50_000, currency: 'USD' },
        }),
      );

      expect(outcome).toBe('currencyMismatch');
      expect(await run(subject.ledger.account('org-a', 'c-6'))).toMatchObject({
        creditLimit: 10_000,
        currency: 'GTQ',
      });
      expect((await subject.customer('org-a', 'c-6'))?.email).toBeUndefined();
    });

    it('writes a price list at the revision read, once per key, and nothing when it moved', async () => {
      const subject = await make();
      await subject.seed('org-a', newCustomer('c-9', 'Taller Luna', '1234567'));
      const stored = await subject.customer('org-a', 'c-9');
      const row = {
        customerId: 'c-9',
        revision: stored?.revision,
        prices: [{ offeringId: 'o-1', amount: 1_250 }],
        change: 'create' as const,
      };

      const first = await run(subject.commands.priceRow('org-a', 'p:2', row));
      const again = await run(subject.commands.priceRow('org-a', 'p:2', row));
      const stale = await run(subject.commands.priceRow('org-a', 'p:3', row));

      expect(first).toEqual({
        outcome: 'created',
        change: 'create',
        customerId: 'c-9',
      });
      expect(again).toEqual({
        outcome: 'replayed',
        change: 'create',
        customerId: 'c-9',
      });
      expect(stale).toBe('changed');
      expect(
        await run(subject.commands.claimed('org-a', 'p:3')),
      ).toBeUndefined();
      const written = await subject.customer('org-a', 'c-9');
      expect(
        written?.prices?.map(({ offeringId, amount }) => ({
          offeringId,
          amount,
        })),
      ).toEqual([{ offeringId: 'o-1', amount: 1_250 }]);
      expect(written?.name).toBe('Taller Luna');

      // Taken off: the list empties, at the revision the first write left.
      await run(
        subject.commands.priceRow('org-a', 'p:4', {
          ...row,
          revision: written?.revision,
          prices: [],
          change: 'update',
        }),
      );
      expect((await subject.customer('org-a', 'c-9'))?.prices ?? []).toEqual(
        [],
      );
      expect(
        await run(
          subject.commands.priceRow('org-a', 'p:5', {
            ...row,
            customerId: 'c-0',
          }),
        ),
      ).toBe('changed');
    });

    it('writes an import record once, under its id', async () => {
      const subject = await make();
      const first = new CustomerImport('clientes.csv');
      first.id = 'import-1';
      first.rowCount = 2;
      first.createdCount = 2;
      first.importedAt = new Date('2026-11-30T10:00:00.000Z');
      const second = new CustomerImport('otro.csv');
      second.id = 'import-1';
      second.rowCount = 9;

      await run(subject.commands.record('org-a', first));
      const answered = await run(subject.commands.record('org-a', second));

      expect(answered).toMatchObject({
        id: 'import-1',
        fileName: 'clientes.csv',
        rowCount: 2,
        createdCount: 2,
      });
    });
  });
};
