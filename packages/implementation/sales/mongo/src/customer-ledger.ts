import {
  type TenantDatabaseResolver,
  TenantDatabaseResolverTag,
  type TenantDirectory,
  TenantDirectoryTag,
} from '@entifix/business';
import {
  deserializeSingleEntity,
  type Entity,
  type EntityConstructor,
  envelopeEntityName,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoClientTag } from '@entifix/mongo';
import {
  isDuplicateKey,
  makeMongoUnitsOfWork,
  mongoUnitFault,
} from '@entifix/mongo/transactions';
import {
  AccountCurrencyMismatch,
  AccountMovement,
  type AccountMovementKind,
  CreditLimitExceeded,
  CreditRefundExceedsCredit,
  CustomerAccount,
  CustomerLedgerTag,
  interestMovementId,
  InterestWaiverExceedsInterest,
  type MovementOutcome,
} from '@r10c/business-ts-sales-management';
import { Effect, Layer, Option } from 'effect';
import type { ClientSession, Db } from 'mongodb';

export const CUSTOMER_ACCOUNT_COLLECTION = envelopeEntityName(CustomerAccount);
export const ACCOUNT_MOVEMENT_COLLECTION = envelopeEntityName(AccountMovement);

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/**
 * One account per customer, and one movement per id — the unique index that
 * makes a reversal happen once, whatever races it.
 */
export const ensureCustomerLedgerIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      await db
        .collection(CUSTOMER_ACCOUNT_COLLECTION)
        .createIndex({ id: 1 }, { unique: true, name: 'id_1' });
      await db
        .collection(ACCOUNT_MOVEMENT_COLLECTION)
        .createIndex({ id: 1 }, { unique: true, name: 'id_1' });
      await db
        .collection(ACCOUNT_MOVEMENT_COLLECTION)
        .createIndex({ customerId: 1, recordedAt: 1 }, { name: 'customer_1' });
    },
    catch: storeUnavailable,
  });

/** The conditional write matched nothing: what to answer is read after. */
class Refused {
  readonly _tag = 'Refused';
}

/** A movement whose id is already written: a reversal that already ran. */
class AlreadyWritten {
  readonly _tag = 'AlreadyWritten';
}

/**
 * The `sales` store's customer ledger, one `sales_<organizationId>` database
 * per call (ADR 0088 §3).
 *
 * Every write is one unit of work over the organization's own database: the
 * balance moves by `$inc` beside the movement that explains it, a charge is a
 * conditional write that matches only while the balance plus the charge stays
 * within the limit, and a refund of held credit one that matches only while
 * the balance stays at or below zero — so two tills cannot both pass a limit,
 * or both hand back the same credit. A payment past the debt is credit the
 * customer holds (ADR 0089 §6). A reversal and a return's credit carry an id
 * derived from what they answer, which the unique index makes happen once.
 *
 * Nothing here is announced: no slice subscribes to a customer's account
 * (ADR 0068).
 */
export const MongoCustomerLedgerLayer = Layer.effect(
  CustomerLedgerTag,
  Effect.gen(function* () {
    const client = yield* MongoClientTag;
    const resolver =
      (yield* TenantDatabaseResolverTag) as TenantDatabaseResolver<Db>;
    const directory = (yield* TenantDirectoryTag) as TenantDirectory<Db>;
    const units = makeMongoUnitsOfWork(client);
    const ensured = new Set<string>();

    const databaseOf = (organizationId: string) =>
      Effect.gen(function* () {
        const db = yield* resolver.forOrganization(organizationId);
        if (!ensured.has(db.databaseName)) {
          yield* ensureCustomerLedgerIndexes(db);
          ensured.add(db.databaseName);
        }
        return db;
      });

    const revive = <T extends Entity>(
      entity: EntityConstructor<T>,
      record: unknown,
    ) =>
      Effect.map(
        deserializeSingleEntity(entity, record).pipe(
          Effect.mapError(storeUnavailable),
        ),
        found => found as T,
      );

    const accountRecord = (db: Db, customerId: string) =>
      Effect.tryPromise({
        try: () =>
          db
            .collection(CUSTOMER_ACCOUNT_COLLECTION)
            .findOne({ id: customerId }, { projection: { _id: 0 } }),
        catch: storeUnavailable,
      });

    const accountOf = (db: Db, customerId: string) =>
      Effect.flatMap(accountRecord(db, customerId), record =>
        record === null
          ? Effect.succeed(undefined)
          : revive(CustomerAccount, record),
      );

    const movementOf = (
      customerId: string,
      kind: AccountMovementKind,
      amount: number,
      currency: string,
      extra: {
        readonly id?: string;
        readonly orderId?: string | undefined;
        readonly orderNumber?: string | undefined;
        readonly reference?: string | undefined;
        readonly at?: Date;
      },
    ) => {
      const movement = new AccountMovement(
        customerId,
        kind,
        amount,
        currency,
        extra.at ?? new Date(),
      );
      movement.id = extra.id ?? globalThis.crypto.randomUUID();
      if (extra.orderId !== undefined) movement.orderId = extra.orderId;
      if (extra.orderNumber !== undefined)
        movement.orderNumber = extra.orderNumber;
      if (extra.reference !== undefined) movement.reference = extra.reference;
      return movement;
    };

    /** The movement inserted and the balance moved by its amount, in one unit. */
    const post = (
      handle: { readonly db: Db; readonly session: ClientSession },
      movement: AccountMovement,
      filter: Record<string, unknown>,
    ) =>
      Effect.gen(function* () {
        const moved = yield* Effect.tryPromise({
          try: () =>
            handle.db.collection(CUSTOMER_ACCOUNT_COLLECTION).findOneAndUpdate(
              { id: movement.customerId, ...filter },
              {
                $inc: {
                  balance: movement.amount,
                  version: 1,
                  // What a waiver may still take off (ADR 0091 §4).
                  ...(movement.kind === 'interest' ||
                  movement.kind === 'interest-waiver'
                    ? { interestOpen: movement.amount }
                    : {}),
                },
              },
              { returnDocument: 'after', session: handle.session },
            ),
          catch: mongoUnitFault,
        });
        if (moved === null) return yield* Effect.fail(new Refused());
        yield* Effect.tryPromise({
          try: () =>
            handle.db.collection(ACCOUNT_MOVEMENT_COLLECTION).insertOne(
              {
                ...serializeEntity(AccountMovement, movement),
                id: movement.id,
              },
              { session: handle.session },
            ),
          catch: error =>
            isDuplicateKey(error)
              ? new AlreadyWritten()
              : mongoUnitFault(error),
        });
        return movement;
      });

    /** A command's earlier answer, from its claim. */
    const remembered = (db: Db, commandId: string) =>
      Effect.flatMap(units.forDatabase(db).replay(commandId), earlier =>
        Option.isNone(earlier)
          ? Effect.fail(storeUnavailable())
          : revive(
              AccountMovement,
              (earlier.value as { record: unknown }).record,
            ),
      );

    /**
     * Run `movement` as one claimed unit. `refused` decides what a filter that
     * matched nothing means, read after the unit gave up; a movement whose
     * random id is already written means the store misbehaved.
     */
    const claimedPost = <E>(
      db: Db,
      movement: AccountMovement,
      filter: Record<string, unknown>,
      commandId: string | undefined,
      refused: () => Effect.Effect<never, E | Unavailable>,
      duplicate: () => Effect.Effect<MovementOutcome, Unavailable> = () =>
        Effect.fail(storeUnavailable()),
    ) =>
      Effect.gen(function* () {
        const outcome = yield* units
          .forDatabase(db)
          .run(unit => post(unit.handle, movement, filter), {
            ...(commandId === undefined
              ? {}
              : { claim: { kind: 'command' as const, commandId } }),
            replay: () => ({
              record: serializeEntity(AccountMovement, movement),
            }),
          });
        if (outcome._tag === 'committed')
          return { _tag: 'recorded', movement } as MovementOutcome;
        if (outcome._tag === 'aborted')
          return outcome.reason._tag === 'Refused'
            ? yield* refused()
            : yield* duplicate();
        return {
          _tag: 'replayed',
          movement: yield* remembered(db, commandId as string),
        } as MovementOutcome;
      });

    /**
     * Open an account in `currency` with no limit, if the customer has none:
     * a deposit or a return's credit may come before any limit was set. An
     * account that exists keeps everything it has.
     */
    const ensureAccount = (db: Db, customerId: string, currency: string) =>
      Effect.tryPromise({
        try: () =>
          db.collection(CUSTOMER_ACCOUNT_COLLECTION).updateOne(
            { id: customerId },
            {
              $setOnInsert: {
                ...(serializeEntity(
                  CustomerAccount,
                  new CustomerAccount(customerId, currency),
                ) as Record<string, unknown>),
                id: customerId,
              },
            },
            { upsert: true },
          ),
        catch: error => error,
      }).pipe(
        // Two first writes racing: the loser's upsert hits the unique index,
        // and the account it wanted is there. Anything else is the store's.
        Effect.catch(error =>
          isDuplicateKey(error) ? Effect.void : Effect.fail(storeUnavailable()),
        ),
      );

    /** A movement read back by its id, as a replay. */
    const replayedMovement = (db: Db, id: string) =>
      Effect.gen(function* () {
        const record = yield* Effect.tryPromise({
          try: () =>
            db
              .collection(ACCOUNT_MOVEMENT_COLLECTION)
              .findOne({ id }, { projection: { _id: 0 } }),
          catch: storeUnavailable,
        });
        if (record === null) return yield* Effect.fail(storeUnavailable());
        return {
          _tag: 'replayed',
          movement: yield* revive<AccountMovement>(AccountMovement, record),
        } as MovementOutcome;
      });

    /** The account in another currency, if that is why a write was refused. */
    const mismatchOf = (
      account: CustomerAccount | undefined,
      customerId: string,
      currency: string,
    ) =>
      account !== undefined && account.currency !== currency
        ? Option.some(
            new AccountCurrencyMismatch({
              customerId,
              currency,
              account: account.currency,
            }),
          )
        : Option.none();

    /** A write that matched no account in its currency: the mismatch. */
    const mismatchRefusal = (db: Db, customerId: string, currency: string) =>
      Effect.gen(function* () {
        // The account was opened in this currency before the write, so the
        // only account it can miss is one kept in another.
        const account = (yield* accountOf(db, customerId)) as CustomerAccount;
        return yield* new AccountCurrencyMismatch({
          customerId,
          currency,
          account: account.currency,
        });
      });

    return {
      account: (organizationId, customerId) =>
        Effect.flatMap(databaseOf(organizationId), db =>
          accountOf(db, customerId),
        ),

      setLimit: (organizationId, customerId, creditLimit, currency) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const mismatch = mismatchOf(
            yield* accountOf(db, customerId),
            customerId,
            currency,
          );
          if (Option.isSome(mismatch)) return yield* mismatch.value;
          const opened = new CustomerAccount(customerId, currency);
          // Everything but the limit, which `$set` writes whether or not the
          // account already existed.
          const onInsert = Object.fromEntries(
            Object.entries(
              serializeEntity(CustomerAccount, opened) as Record<
                string,
                unknown
              >,
            ).filter(([member]) => member !== 'creditLimit'),
          );
          yield* Effect.tryPromise({
            try: () =>
              db.collection(CUSTOMER_ACCOUNT_COLLECTION).updateOne(
                { id: customerId },
                {
                  $set: { creditLimit },
                  $setOnInsert: { ...onInsert, id: customerId },
                },
                { upsert: true },
              ),
            catch: storeUnavailable,
          }).pipe(
            // Two first limits racing: the loser finds the account and sets it.
            Effect.retry({ times: 1 }),
          );
          return (yield* accountOf(db, customerId)) as CustomerAccount;
        }),

      charge: (organizationId, request, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const movement = movementOf(
            request.customerId,
            'charge',
            request.amount,
            request.currency,
            { orderId: request.orderId, orderNumber: request.orderNumber },
          );
          return yield* claimedPost(
            db,
            movement,
            {
              currency: request.currency,
              $expr: {
                $lte: [{ $add: ['$balance', request.amount] }, '$creditLimit'],
              },
            },
            commandId,
            () =>
              Effect.gen(function* () {
                const account = yield* accountOf(db, request.customerId);
                const mismatch = mismatchOf(
                  account,
                  request.customerId,
                  request.currency,
                );
                if (Option.isSome(mismatch)) return yield* mismatch.value;
                return yield* new CreditLimitExceeded({
                  customerId: request.customerId,
                  requested: request.amount,
                  available:
                    account === undefined
                      ? 0
                      : Math.max(0, account.creditLimit - account.balance),
                });
              }),
          );
        }),

      reverseCharge: (organizationId, chargeId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const record = yield* Effect.tryPromise({
            try: () =>
              db
                .collection(ACCOUNT_MOVEMENT_COLLECTION)
                .findOne(
                  { id: chargeId, kind: 'charge' },
                  { projection: { _id: 0 } },
                ),
            catch: storeUnavailable,
          });
          if (record === null) return 'not-charged' as const;
          const charge = yield* revive<AccountMovement>(
            AccountMovement,
            record,
          );
          const reversal = movementOf(
            charge.customerId,
            'charge-reversal',
            -charge.amount,
            charge.currency,
            {
              id: `${chargeId}:reversal`,
              orderId: charge.orderId,
              orderNumber: charge.orderNumber,
              reference: chargeId,
            },
          );
          const outcome = yield* units
            .forDatabase(db)
            .run(unit => post(unit.handle, reversal, {}), {});
          if (outcome._tag === 'committed') return 'reversed' as const;
          return 'not-charged' as const;
        }),

      pay: (organizationId, request, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const movement = movementOf(
            request.customerId,
            'payment',
            -request.amount,
            request.currency,
            { reference: request.reference },
          );
          yield* ensureAccount(db, request.customerId, request.currency);
          return yield* claimedPost(
            db,
            movement,
            { currency: request.currency },
            commandId,
            () => mismatchRefusal(db, request.customerId, request.currency),
          );
        }),

      credit: (organizationId, request, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const id = `${request.returnId}:credit`;
          const movement = movementOf(
            request.customerId,
            'return-credit',
            -request.amount,
            request.currency,
            {
              id,
              orderId: request.orderId,
              orderNumber: request.orderNumber,
              reference: request.returnId,
            },
          );
          yield* ensureAccount(db, request.customerId, request.currency);
          return yield* claimedPost(
            db,
            movement,
            { currency: request.currency },
            commandId,
            () => mismatchRefusal(db, request.customerId, request.currency),
            // Another command already credited this return.
            () => replayedMovement(db, id),
          );
        }),

      refundCredit: (organizationId, request, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const movement = movementOf(
            request.customerId,
            'credit-refund',
            request.amount,
            request.currency,
            { reference: request.reference },
          );
          return yield* claimedPost(
            db,
            movement,
            {
              currency: request.currency,
              $expr: { $lte: [{ $add: ['$balance', request.amount] }, 0] },
            },
            commandId,
            () =>
              Effect.gen(function* () {
                const account = yield* accountOf(db, request.customerId);
                const mismatch = mismatchOf(
                  account,
                  request.customerId,
                  request.currency,
                );
                if (Option.isSome(mismatch)) return yield* mismatch.value;
                return yield* new CreditRefundExceedsCredit({
                  customerId: request.customerId,
                  credit: Math.max(0, -(account?.balance ?? 0)),
                });
              }),
          );
        }),

      // ADR 0091 §3: the month's id makes a second post a replay.
      postInterest: (organizationId, request) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const id = interestMovementId(request.customerId, request.period);
          const movement = movementOf(
            request.customerId,
            'interest',
            request.amount,
            request.currency,
            { id, reference: request.period, at: request.at },
          );
          return yield* claimedPost(
            db,
            movement,
            { currency: request.currency },
            undefined,
            () =>
              Effect.gen(function* () {
                const account = yield* accountOf(db, request.customerId);
                return yield* new AccountCurrencyMismatch({
                  customerId: request.customerId,
                  currency: request.currency,
                  account: account?.currency ?? '',
                });
              }),
            () => replayedMovement(db, id),
          );
        }),

      waiveInterest: (organizationId, request, commandId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const movement = movementOf(
            request.customerId,
            'interest-waiver',
            -request.amount,
            request.currency,
            { reference: request.reference },
          );
          return yield* claimedPost(
            db,
            movement,
            {
              currency: request.currency,
              interestOpen: { $gte: request.amount },
            },
            commandId,
            () =>
              Effect.gen(function* () {
                const account = yield* accountOf(db, request.customerId);
                const mismatch = mismatchOf(
                  account,
                  request.customerId,
                  request.currency,
                );
                if (Option.isSome(mismatch)) return yield* mismatch.value;
                return yield* new InterestWaiverExceedsInterest({
                  customerId: request.customerId,
                  interest: account?.interestOpen ?? 0,
                });
              }),
          );
        }),

      // ADR 0091 §5: the reminder goes to whoever moves the stamp from the
      // value they read.
      claimReminder: (organizationId, customerId, read, at) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const claimed = yield* Effect.tryPromise({
            try: () =>
              db.collection(CUSTOMER_ACCOUNT_COLLECTION).updateOne(
                {
                  id: customerId,
                  remindedAt: read === undefined ? { $exists: false } : read,
                },
                { $set: { remindedAt: at } },
              ),
            catch: storeUnavailable,
          });
          return claimed.modifiedCount === 1;
        }),

      owing: () =>
        Effect.gen(function* () {
          const owing: { organizationId: string; customerId: string }[] = [];
          for (const { organizationId, handle } of yield* directory.list()) {
            const records = yield* Effect.tryPromise({
              try: () =>
                handle
                  .collection(CUSTOMER_ACCOUNT_COLLECTION)
                  .find(
                    { balance: { $gt: 0 } },
                    { projection: { _id: 0, id: 1 } },
                  )
                  .toArray(),
              catch: storeUnavailable,
            });
            for (const record of records)
              owing.push({ organizationId, customerId: String(record['id']) });
          }
          return owing;
        }),

      movements: (organizationId, customerId) =>
        Effect.gen(function* () {
          const db = yield* databaseOf(organizationId);
          const records = yield* Effect.tryPromise({
            try: () =>
              db
                .collection(ACCOUNT_MOVEMENT_COLLECTION)
                .find({ customerId }, { projection: { _id: 0 } })
                .sort({ recordedAt: 1 })
                .toArray(),
            catch: storeUnavailable,
          });
          return yield* Effect.forEach(records, record =>
            revive(AccountMovement, record),
          );
        }),
    };
  }),
);
