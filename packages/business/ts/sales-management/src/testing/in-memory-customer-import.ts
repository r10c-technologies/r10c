import { Effect } from 'effect';

import { Customer } from '../entities/customer';
import type { CustomerImport } from '../entities/customer-import';
import type {
  CustomerImportCommands,
  CustomerRowOutcome,
} from '../ports/customer-import';
import { CustomerPriceRow } from '../values/customer-price';
import {
  type InMemoryCustomerLedger,
  makeInMemoryCustomerLedger,
} from './in-memory-customer-ledger';

/** A stored customer, copied so a caller's later edits do not reach the store. */
const copyOf = (customer: Customer) => {
  const out = new Customer(customer.name);
  out.id = customer.id;
  out.taxIdType = customer.taxIdType;
  out.taxId = customer.taxId;
  out.phone = customer.phone;
  out.email = customer.email;
  out.status = customer.status;
  out.prices = customer.prices;
  out.revision = customer.revision;
  return out;
};

/**
 * A {@link CustomerImportCommands} held in memory, over an in-memory ledger it
 * shares with the caller: the customers each organization holds, the claims
 * each key wrote and the records written. It runs
 * `describeCustomerImportCommandsContract`.
 */
export const makeInMemoryCustomerImportCommands = (
  ledger: InMemoryCustomerLedger = makeInMemoryCustomerLedger(),
): CustomerImportCommands & {
  readonly ledger: InMemoryCustomerLedger;
  /** The customer as stored, or nothing. */
  readonly customer: (
    organizationId: string,
    customerId: string,
  ) => Customer | undefined;
  /** Store a customer as a form save would, for a spec to import over. */
  readonly seed: (organizationId: string, customer: Customer) => void;
} => {
  const claims = new Map<string, CustomerRowOutcome>();
  const customers = new Map<string, Customer>();
  const records = new Map<string, CustomerImport>();
  const at = (organizationId: string, key: unknown) =>
    `${organizationId}/${String(key)}`;

  return {
    ledger,
    customer: (organizationId, customerId) => {
      const stored = customers.get(at(organizationId, customerId));
      return stored === undefined ? undefined : copyOf(stored);
    },
    seed: (organizationId, customer) => {
      customers.set(at(organizationId, customer.id), copyOf(customer));
    },

    claimed: (organizationId, key) =>
      Effect.sync(() => claims.get(at(organizationId, key))),

    importRow: (organizationId, key, row) =>
      Effect.gen(function* () {
        const known = claims.get(at(organizationId, key));
        if (known !== undefined)
          return { ...known, outcome: 'replayed' as const };
        const id = String(row.customer.id);
        const stored = customers.get(at(organizationId, id));
        if (
          row.change === 'update' &&
          (stored === undefined || stored.revision !== row.customer.revision)
        )
          return 'changed' as const;
        const account = yield* ledger.account(organizationId, id);
        const currency = row.limit?.currency ?? row.opening?.currency;
        if (
          account !== undefined &&
          currency !== undefined &&
          account.currency !== currency
        )
          return 'currencyMismatch' as const;
        if (row.opening !== undefined && (account?.version ?? 0) > 0)
          return 'accountMoved' as const;

        const written = copyOf(row.customer);
        if (row.change === 'update' && stored !== undefined) {
          // Only what a row may change; the prices and the status stay.
          written.prices = stored.prices;
          written.status = stored.status;
        }
        written.revision = (stored?.revision ?? 0) + 1;
        customers.set(at(organizationId, id), written);
        if (row.limit !== undefined)
          yield* Effect.orDie(
            ledger.setLimit(
              organizationId,
              id,
              row.limit.creditLimit,
              row.limit.currency,
            ),
          );
        if (row.opening !== undefined)
          ledger.postOpening(organizationId, id, row.opening);
        const outcome: CustomerRowOutcome = {
          outcome: 'created',
          change: row.change,
          customerId: id,
        };
        claims.set(at(organizationId, key), {
          ...outcome,
          outcome: 'replayed',
        });
        return outcome;
      }),

    priceRow: (organizationId, key, row) =>
      Effect.sync(() => {
        const known = claims.get(at(organizationId, key));
        if (known !== undefined)
          return { ...known, outcome: 'replayed' as const };
        const stored = customers.get(at(organizationId, row.customerId));
        if (stored === undefined || stored.revision !== row.revision)
          return 'changed' as const;
        const written = copyOf(stored);
        written.prices =
          row.prices.length === 0
            ? undefined
            : row.prices.map(
                ({ offeringId, amount }) =>
                  new CustomerPriceRow(offeringId, amount),
              );
        written.revision = (stored.revision ?? 0) + 1;
        customers.set(at(organizationId, row.customerId), written);
        const outcome: CustomerRowOutcome = {
          outcome: 'created',
          change: row.change,
          customerId: row.customerId,
        };
        claims.set(at(organizationId, key), {
          ...outcome,
          outcome: 'replayed',
        });
        return outcome;
      }),

    record: (organizationId, customerImport) =>
      Effect.sync(() => {
        const key = at(organizationId, customerImport.id);
        const stored = records.get(key);
        if (stored !== undefined) return stored;
        records.set(key, customerImport);
        return customerImport;
      }),
  };
};
