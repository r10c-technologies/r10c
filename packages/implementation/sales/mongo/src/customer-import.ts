import {
  type TenantDatabaseResolver,
  TenantDatabaseResolverTag,
} from '@entifix/business';
import {
  bumpRevision,
  envelopeEntityName,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import {
  makeMongoUnitsOfWork,
  mongoUnitFault,
  readCommandReplay,
  writeRecordOnce,
} from '@entifix/mongo/transactions';
import {
  AccountMovement,
  Customer,
  CustomerAccount,
  CustomerImport,
  CustomerImportCommandsTag,
  type CustomerRowOutcome,
  type CustomerRowRefused,
} from '@r10c/business-ts-sales-management';
import { Effect, Layer, Option } from 'effect';
import type { Db } from 'mongodb';

import {
  ACCOUNT_MOVEMENT_COLLECTION,
  CUSTOMER_ACCOUNT_COLLECTION,
  ensureCustomerLedgerIndexes,
} from './customer-ledger.js';

export const CUSTOMER_COLLECTION = envelopeEntityName(Customer);
export const CUSTOMER_IMPORT_COLLECTION = envelopeEntityName(CustomerImport);

/** What a row's claim is answered with. */
interface RowReplay {
  readonly change: 'create' | 'update';
  readonly customerId: string;
}

/**
 * A driver call inside the unit, failing as the unit reads a fault: a write
 * conflict reruns the unit, anything else rolls it back.
 */
const store = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: mongoUnitFault });

/** A stored answer that will not read back is the store failing. */
const unreadable = () => new Unavailable({ dependency: 'mongo' });

const asReplay = (value: unknown): RowReplay | undefined => {
  const { change, customerId } = Object(value) as Partial<RowReplay>;
  return (change === 'create' || change === 'update') &&
    typeof customerId === 'string'
    ? { change, customerId }
    : undefined;
};

/** Why a row's unit gave up, claiming nothing. */
class RowRefused {
  readonly _tag = 'RowRefused';
  constructor(readonly reason: CustomerRowRefused) {}
}

/**
 * Matches a record still at the revision a decision read it at (ADR 0079 §4).
 * A seeded customer has none until its first save, and that absence is what
 * the decision read — so it must still be absent, never "any revision".
 */
const atRevision = (revision: number | undefined) => ({
  revision: revision ?? { $exists: false },
});

/**
 * The customer import's writes, over the organization's own `sales_<id>`
 * database (ADR 0088 §8).
 *
 * Each row is **one unit of work claimed by its key**: the customer, the
 * account's limit and the opening movement with the balance it moves, all in
 * one transaction, so a failure leaves nothing and a second attempt answers
 * what the first wrote. An update is conditional on the revision the row was
 * read at; an opening is conditional on an account that has never moved
 * (`version` 0), so it is only ever the first line. Nothing is announced: no
 * slice subscribes to a vendor's customers (ADR 0068).
 */
export const MongoCustomerImportCommandsLayer = Layer.effect(
  CustomerImportCommandsTag,
  Effect.gen(function* () {
    const client = yield* MongoClientTag;
    const resolver =
      (yield* TenantDatabaseResolverTag) as TenantDatabaseResolver<Db>;
    const units = makeMongoUnitsOfWork(client);
    const indexed = new Set<string>();

    const databaseOf = (organizationId: string) =>
      Effect.gen(function* () {
        const db = yield* resolver.forOrganization(organizationId);
        if (!indexed.has(db.databaseName)) {
          yield* ensureCustomerLedgerIndexes(db);
          indexed.add(db.databaseName);
        }
        return db;
      });

    const replayed = (value: unknown) =>
      Effect.gen(function* () {
        const ids = asReplay(value);
        if (ids === undefined) return yield* Effect.fail(unreadable());
        return { outcome: 'replayed', ...ids } satisfies CustomerRowOutcome;
      });

    return {
      claimed: (organizationId, key) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const replay = yield* readCommandReplay(db, key);
          if (Option.isNone(replay)) return undefined;
          return yield* replayed(replay.value);
        }),

      importRow: (organizationId, key, row) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const { customer } = row;
          const id = String(customer.id);
          const currency = row.limit?.currency ?? row.opening?.currency;
          const outcome = yield* units.forDatabase(db).run(
            unit =>
              Effect.gen(function* () {
                const { session } = unit.handle;
                const collection = (name: string) =>
                  unit.handle.db.collection(name);
                if (row.change === 'create') {
                  customer.revision = 1;
                  yield* store(() =>
                    collection(CUSTOMER_COLLECTION).insertOne(
                      { ...serializeEntity(Customer, customer), id },
                      { session },
                    ),
                  );
                } else {
                  // What a row may change on a customer, and nothing else:
                  // never its prices, never its status.
                  const moved = yield* store(() =>
                    collection(CUSTOMER_COLLECTION).updateOne(
                      { id, ...atRevision(customer.revision) },
                      {
                        $set: {
                          name: customer.name,
                          taxIdType: customer.taxIdType,
                          ...(customer.taxId === undefined
                            ? {}
                            : { taxId: customer.taxId }),
                          ...(customer.phone === undefined
                            ? {}
                            : { phone: customer.phone }),
                          ...(customer.email === undefined
                            ? {}
                            : { email: customer.email }),
                        },
                        ...bumpRevision.mongo,
                      },
                      { session },
                    ),
                  );
                  if (moved.matchedCount === 0)
                    return yield* Effect.fail(new RowRefused('changed'));
                }

                if (currency !== undefined) {
                  const account = yield* store(() =>
                    collection(CUSTOMER_ACCOUNT_COLLECTION).findOne(
                      { id },
                      { session, projection: { _id: 0 } },
                    ),
                  );
                  if (account !== null && account.currency !== currency)
                    return yield* Effect.fail(
                      new RowRefused('currencyMismatch'),
                    );
                  // Everything but the limit and the balance, which the
                  // writes below set whether or not the account existed.
                  const onInsert = Object.fromEntries(
                    Object.entries(
                      serializeEntity(
                        CustomerAccount,
                        new CustomerAccount(id, currency),
                      ) as Record<string, unknown>,
                    ).filter(
                      ([member]) =>
                        member !== 'creditLimit' && member !== 'balance',
                    ),
                  );
                  yield* store(() =>
                    collection(CUSTOMER_ACCOUNT_COLLECTION).updateOne(
                      { id },
                      {
                        ...(row.limit === undefined
                          ? {}
                          : { $set: { creditLimit: row.limit.creditLimit } }),
                        $setOnInsert: {
                          ...onInsert,
                          id,
                          ...(row.limit === undefined
                            ? { creditLimit: 0 }
                            : {}),
                          balance: 0,
                        },
                      },
                      { upsert: true, session },
                    ),
                  );
                }

                if (row.opening !== undefined) {
                  const opening = new AccountMovement(
                    id,
                    'opening',
                    row.opening.amount,
                    row.opening.currency,
                    row.opening.at,
                  );
                  opening.id = globalThis.crypto.randomUUID();
                  // Only an account that never moved takes it: a sale or a
                  // payment since would leave it a debt with no place in time.
                  const opened = yield* store(() =>
                    collection(CUSTOMER_ACCOUNT_COLLECTION).updateOne(
                      {
                        id,
                        $or: [{ version: 0 }, { version: { $exists: false } }],
                      },
                      { $inc: { balance: opening.amount, version: 1 } },
                      { session },
                    ),
                  );
                  if (opened.matchedCount === 0)
                    return yield* Effect.fail(new RowRefused('accountMoved'));
                  yield* store(() =>
                    collection(ACCOUNT_MOVEMENT_COLLECTION).insertOne(
                      {
                        ...serializeEntity(AccountMovement, opening),
                        id: opening.id,
                      },
                      { session },
                    ),
                  );
                }
                return {
                  change: row.change,
                  customerId: id,
                } satisfies RowReplay;
              }),
            {
              claim: { kind: 'command', commandId: key },
              replay: ids => ids,
            },
          );
          if (outcome._tag === 'committed')
            return { outcome: 'created', ...outcome.value } as const;
          // A unit gives up only by refusing the row; a fault fails it.
          if (outcome._tag === 'aborted') return outcome.reason.reason;
          return yield* replayed(
            Option.getOrUndefined(
              (outcome as { readonly replay: Option.Option<unknown> }).replay,
            ),
          );
        }),

      priceRow: (organizationId, key, row) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const prices = row.prices.map(({ offeringId, amount }) => ({
            offeringId,
            amount,
          }));
          // The whole list, at the revision the row read it at (ADR 0088
          // §10): a price is never merged into a list somebody else moved.
          const outcome = yield* units.forDatabase(db).run(
            unit =>
              Effect.gen(function* () {
                const moved = yield* store(() =>
                  unit.handle.db.collection(CUSTOMER_COLLECTION).updateOne(
                    { id: row.customerId, ...atRevision(row.revision) },
                    {
                      ...(prices.length === 0
                        ? { $unset: { prices: '' } }
                        : { $set: { prices } }),
                      ...bumpRevision.mongo,
                    },
                    { session: unit.handle.session },
                  ),
                );
                if (moved.matchedCount === 0)
                  return yield* Effect.fail(new RowRefused('changed'));
                return {
                  change: row.change,
                  customerId: row.customerId,
                } satisfies RowReplay;
              }),
            {
              claim: { kind: 'command', commandId: key },
              replay: ids => ids,
            },
          );
          if (outcome._tag === 'committed')
            return { outcome: 'created', ...outcome.value } as const;
          if (outcome._tag === 'aborted') return 'changed' as const;
          return yield* replayed(
            Option.getOrUndefined(
              (outcome as { readonly replay: Option.Option<unknown> }).replay,
            ),
          );
        }),

      record: (organizationId, customerImport) =>
        Effect.flatMap(databaseOf(organizationId), db =>
          // Two attempts racing on one sheet write one record and both
          // answer it (entifix ADR 0037).
          writeRecordOnce(units, db, CustomerImport, customerImport),
        ),
    };
  }),
);
