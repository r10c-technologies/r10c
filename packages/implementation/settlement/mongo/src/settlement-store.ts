import {
  deserializeSingleEntity,
  envelopeEntityName,
  NotFound,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import { collectedByVendor } from '@r10c/business-ts-sales-vocabulary';
import {
  Agreement,
  type CarriedPayout,
  type CollectedBy,
  CommissionEntry,
  type CommissionEntryKind,
  type FoldOutcome,
  netCarried,
  PayoutDisbursementTag,
  payoutFor,
  PayoutNotPending,
  payoutStatusFor,
  returnReversalOf,
  reversalOf,
  type RunOutcome,
  runStatusFor,
  SaleJoinTag,
  SettlementLedgerTag,
  SettlementRun,
  SettlementRunStoreTag,
  type VendorCommission,
  VendorPayout,
} from '@r10c/business-ts-settlement-management';
import { Effect, Layer, Option } from 'effect';
import type { ClientSession, Db } from 'mongodb';

export const AGREEMENT_COLLECTION = envelopeEntityName(Agreement);
export const COMMISSION_ENTRY_COLLECTION = envelopeEntityName(CommissionEntry);
export const SETTLEMENT_RUN_COLLECTION = envelopeEntityName(SettlementRun);
export const VENDOR_PAYOUT_COLLECTION = envelopeEntityName(VendorPayout);
/**
 * Every listed vendor's carried payouts, in one read: a run nets each
 * vendor's own, and one query per vendor made a run's cost grow with the
 * number of sellers it paid.
 */
const carriedByVendor = (
  db: Db,
  vendorIds: readonly string[],
  session: ClientSession,
) =>
  db
    .collection<CarriedPayout & { vendorId: string }>(VENDOR_PAYOUT_COLLECTION)
    .find(
      { vendorId: { $in: [...vendorIds] }, status: 'carried' },
      {
        session,
        projection: { _id: 0, id: 1, amount: 1, currency: 1, vendorId: 1 },
      },
    )
    .toArray()
    .then(rows => {
      const byVendor = new Map<string, CarriedPayout[]>();
      for (const { vendorId, ...payout } of rows) {
        byVendor.set(vendorId, [...(byVendor.get(vendorId) ?? []), payout]);
      }
      return byVendor;
    });

/** One join record per order: both halves of the sale and of its reversal. */
export const PENDING_SALE_COLLECTION = 'settlement_pending_sale';

/**
 * A vendor's carried payouts: what a run nets into its own (in its unit) and
 * what the balance nets the same way, so the two cannot read differently.
 */
const carriedOf = (db: Db, vendorId: string) =>
  db
    .collection<CarriedPayout>(VENDOR_PAYOUT_COLLECTION)
    .find(
      { vendorId, status: 'carried' },
      { projection: { _id: 0, id: 1, amount: 1, currency: 1 } },
    )
    .toArray();

interface PendingSale {
  readonly orderId: string;
  readonly commissions?: readonly VendorCommission[];
  readonly paymentMethod?: string;
  readonly channelType?: string;
  readonly decidedAt?: string;
  readonly captured?: number;
  readonly folded: boolean;
  readonly cancelledAt?: string;
  readonly refundedAt?: string;
  readonly refunded?: number;
  readonly reversed?: boolean;
  readonly voided?: boolean;
  /** Each return of the sale, reversed once (ADR 0089 §4). */
  readonly returns?: readonly PendingReturn[];
}

interface PendingReturn {
  readonly returnId: string;
  readonly returnedAt: string;
  readonly returned: number;
  readonly reversed: boolean;
}

interface LedgerLine {
  readonly vendorId: string;
  readonly saleAmount: number;
  readonly commissionAmount: number;
  readonly currency: string;
  readonly occurredAt: Date;
  readonly collectedBy?: CollectedBy;
}

/**
 * The indexes the ledger's invariants rest on. Three are load-bearing rather
 * than performance work: one sale entry per order and vendor and kind — and
 * one reversal per return, which a return's id tells apart — one payout per
 * vendor per run, and one join record per order.
 */
export const ensureSettlementIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      await db
        .collection(AGREEMENT_COLLECTION)
        .createIndex({ vendorId: 1, effectiveFrom: -1 }, { name: 'vendor_1' });
      await db
        .collection(COMMISSION_ENTRY_COLLECTION)
        .createIndex(
          { orderId: 1, vendorId: 1, kind: 1, returnId: 1 },
          { unique: true, name: 'order_vendor_kind_return_1' },
        );
      await db
        .collection(COMMISSION_ENTRY_COLLECTION)
        .createIndex({ runId: 1, occurredAt: 1 }, { name: 'run_occurred_1' });
      await db
        .collection(COMMISSION_ENTRY_COLLECTION)
        .createIndex({ vendorId: 1, occurredAt: -1 }, { name: 'vendor_1' });
      await db
        .collection(VENDOR_PAYOUT_COLLECTION)
        .createIndex(
          { vendorId: 1, runId: 1 },
          { unique: true, name: 'vendor_run_1' },
        );
      await db
        .collection(VENDOR_PAYOUT_COLLECTION)
        .createIndex({ vendorId: 1, status: 1 }, { name: 'vendor_status_1' });
      await db
        .collection(VENDOR_PAYOUT_COLLECTION)
        .createIndex({ runId: 1, status: 1 }, { name: 'run_status_1' });
      await db
        .collection(SETTLEMENT_RUN_COLLECTION)
        .createIndex({ periodStart: 1, periodEnd: 1 }, { name: 'period_1' });
      await db
        .collection(PENDING_SALE_COLLECTION)
        .createIndex({ orderId: 1 }, { unique: true, name: 'orderId_1' });
    },
    catch: () => new Unavailable({ dependency: 'mongo' }),
  });

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

const entryDocuments = (
  orderId: string,
  commissions: readonly VendorCommission[],
  occurredAt: string,
  kind: CommissionEntryKind,
  collectedBy: CollectedBy,
  returnId?: string,
) =>
  commissions.map(commission => {
    const entry = new CommissionEntry(
      orderId,
      commission.vendorId,
      commission.saleAmount,
      commission.commissionAmount,
      commission.currency,
      new Date(occurredAt),
      kind,
    );
    entry.id = globalThis.crypto.randomUUID();
    entry.collectedBy = collectedBy;
    if (returnId !== undefined) entry.returnId = returnId;
    return { ...serializeEntity(CommissionEntry, entry), id: entry.id };
  });

/**
 * The commission join, the settlement run and the vendor's balance read over
 * the `settlement` store.
 *
 * Each message's half lands on the order's join record in one unit with the
 * message's claim; whichever completes a pair writes its entries there too.
 * A run claims every unsettled line and writes the payouts and the run in one
 * unit. It announces nothing: no slice subscribes to a completed run (ADR 0068).
 */
export const MongoSettlementStoreLayer = Layer.unwrap(
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;

    yield* ensureSettlementIndexes(db);

    const promise = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: storeUnavailable });
    /** {@link promise}, for a driver call inside a unit's session. */
    const inUnitPromise = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: mongoUnitFault });

    const agreementsFor = (vendorIds: readonly string[]) =>
      Effect.gen(function* () {
        const documents = yield* promise(() =>
          db
            .collection(AGREEMENT_COLLECTION)
            .find(
              { vendorId: { $in: [...vendorIds] } },
              { projection: { _id: 0 } },
            )
            .sort({ effectiveFrom: -1 })
            .toArray(),
        );
        // Newest first, so the first one seen per vendor is the one in force.
        const agreements = new Map<string, Agreement>();
        for (const document of documents) {
          // A stored document is never null, so it always reads back as one.
          const agreement = (yield* deserializeSingleEntity(
            Agreement,
            document,
          ).pipe(Effect.mapError(storeUnavailable))) as Agreement;
          if (!agreements.has(agreement.vendorId)) {
            agreements.set(agreement.vendorId, agreement);
          }
        }
        return agreements as ReadonlyMap<string, Agreement>;
      });

    /** The fold inside one unit: merge the half, then write whatever it completed. */
    const fold = (
      session: ClientSession,
      orderId: string,
      half: Record<string, unknown>,
    ) =>
      Effect.gen(function* () {
        const sales = db.collection<PendingSale>(PENDING_SALE_COLLECTION);
        const ledger = db.collection(COMMISSION_ENTRY_COLLECTION);

        const onInsert = {
          orderId,
          folded: false,
          reversed: false,
          voided: false,
        };
        const returnId = half['returnId'];
        // A return joins the list once, whatever the redelivery; every other
        // half is a field set on the join.
        const merged = (
          typeof returnId === 'string'
            ? yield* Effect.gen(function* () {
                yield* inUnitPromise(() =>
                  sales.updateOne(
                    { orderId },
                    { $setOnInsert: { ...onInsert, returns: [] } },
                    { upsert: true, session },
                  ),
                );
                return yield* inUnitPromise(() =>
                  sales.findOneAndUpdate(
                    { orderId, 'returns.returnId': { $ne: returnId } },
                    {
                      $push: {
                        returns: {
                          ...(half as Omit<PendingReturn, 'reversed'>),
                          reversed: false,
                        },
                      },
                    },
                    {
                      returnDocument: 'after',
                      projection: { _id: 0 },
                      session,
                    },
                  ),
                );
              })
            : yield* inUnitPromise(() =>
                sales.findOneAndUpdate(
                  { orderId },
                  { $set: half, $setOnInsert: onInsert },
                  {
                    upsert: true,
                    returnDocument: 'after',
                    projection: { _id: 0 },
                    session,
                  },
                ),
              )
        ) as PendingSale | null;
        // A return already on the join: its redelivery folds nothing.
        if (merged === null) return { kind: 'waiting' } as FoldOutcome;

        // Who holds the money, from the placement's tender and channel: the
        // vendor's own channel, cash on delivery or a payment link (ADR 0024,
        // ADR 0081 §5). Unknown until the placement arrives, and nothing is
        // folded before then.
        const byVendor =
          typeof merged.paymentMethod === 'string' &&
          collectedByVendor(merged.paymentMethod, merged.channelType);
        // An order whose vendor collects — cash on delivery, a payment link
        // — cancelled before anything was collected: nothing to settle and
        // nothing to reverse, ever (ADR 0081 §5).
        if (
          merged.voided === true ||
          (!merged.folded &&
            byVendor &&
            merged.cancelledAt !== undefined &&
            merged.decidedAt === undefined)
        ) {
          yield* inUnitPromise(() =>
            sales.updateOne(
              { orderId },
              { $set: { voided: true } },
              { session },
            ),
          );
          return { kind: 'voided' } as FoldOutcome;
        }

        let folded = 0;
        let reversed = 0;
        let saleFolded = merged.folded;
        const collectedBy: CollectedBy = byVendor ? 'vendor' : 'platform';

        // The sale: its priced lines and the capture, both present.
        if (
          !saleFolded &&
          merged.commissions !== undefined &&
          merged.decidedAt !== undefined
        ) {
          yield* inUnitPromise(() =>
            sales.updateOne(
              { orderId },
              { $set: { folded: true } },
              { session },
            ),
          );
          saleFolded = true;
          const documents = entryDocuments(
            orderId,
            merged.commissions,
            merged.decidedAt,
            'sale',
            collectedBy,
          );
          if (documents.length > 0) {
            yield* inUnitPromise(() =>
              ledger.insertMany(documents, { session }),
            );
          }
          folded = documents.length;
        }

        // The reversal: the cancellation and the refund, both present — and
        // only after the sale, which it mirrors from the ledger.
        if (
          saleFolded &&
          merged.reversed !== true &&
          merged.cancelledAt !== undefined &&
          merged.refundedAt !== undefined
        ) {
          const refundedAt = merged.refundedAt;
          yield* inUnitPromise(() =>
            sales.updateOne(
              { orderId },
              { $set: { reversed: true } },
              { session },
            ),
          );
          const lines = (yield* inUnitPromise(() =>
            ledger.find({ orderId, kind: 'sale' }, { session }).toArray(),
          )) as unknown as LedgerLine[];
          // A refund half carries its amount, and a folded sale its capture.
          const share =
            (merged.refunded as number) / (merged.captured as number);
          const documents = entryDocuments(
            orderId,
            lines.map(line => reversalOf(line, share)),
            refundedAt,
            'reversal',
            collectedBy,
          );
          if (documents.length > 0) {
            yield* inUnitPromise(() =>
              ledger.insertMany(documents, { session }),
            );
          }
          reversed = documents.length;
        }

        // Each return not yet reversed, once the sale it mirrors is folded:
        // its share telescoped onto the returns before it (ADR 0089 §4).
        const returns = merged.returns ?? [];
        if (
          saleFolded &&
          merged.captured !== undefined &&
          returns.some(each => !each.reversed)
        ) {
          const captured = merged.captured;
          const lines = (yield* inUnitPromise(() =>
            ledger.find({ orderId, kind: 'sale' }, { session }).toArray(),
          )) as unknown as LedgerLine[];
          let before = returns
            .filter(each => each.reversed)
            .reduce((sum, each) => sum + each.returned, 0);
          const settled: PendingReturn[] = [];
          for (const each of returns) {
            if (each.reversed) {
              settled.push(each);
              continue;
            }
            const documents = entryDocuments(
              orderId,
              lines.map(line =>
                returnReversalOf(line, before, each.returned, captured),
              ),
              each.returnedAt,
              'reversal',
              collectedBy,
              each.returnId,
            );
            if (documents.length > 0) {
              yield* inUnitPromise(() =>
                ledger.insertMany(documents, { session }),
              );
            }
            reversed += documents.length;
            before += each.returned;
            settled.push({ ...each, reversed: true });
          }
          yield* inUnitPromise(() =>
            sales.updateOne(
              { orderId },
              { $set: { returns: settled } },
              { session },
            ),
          );
        }

        return (
          folded > 0 || reversed > 0
            ? { kind: 'written', folded, reversed }
            : { kind: 'waiting' }
        ) as FoldOutcome;
      });

    const settle = (
      session: ClientSession,
      periodStart: Date,
      periodEnd: Date,
    ) =>
      Effect.gen(function* () {
        const runId = globalThis.crypto.randomUUID();
        const entries = db.collection<LedgerLine>(COMMISSION_ENTRY_COLLECTION);
        const runDocument = (status: 'calculated' | 'paid' | 'cancelled') => {
          const run = new SettlementRun(periodStart, periodEnd);
          run.id = runId;
          run.status = status;
          return { ...serializeEntity(SettlementRun, run), id: runId };
        };

        const claimed = yield* inUnitPromise(() =>
          entries.updateMany(
            {
              runId: { $exists: false },
              occurredAt: { $gte: periodStart, $lte: periodEnd },
            },
            { $set: { runId } },
            { session },
          ),
        );
        if (claimed.modifiedCount === 0) {
          // A sibling sweep took them first: record the empty attempt rather
          // than leave it unexplained.
          yield* inUnitPromise(() =>
            db
              .collection(SETTLEMENT_RUN_COLLECTION)
              .insertOne(runDocument('cancelled'), { session }),
          );
          return undefined;
        }

        const rows = yield* inUnitPromise(() =>
          entries.find({ runId }, { session }).toArray(),
        );
        const byVendor = new Map<string, LedgerLine[]>();
        for (const row of rows) {
          byVendor.set(row.vendorId, [
            ...(byVendor.get(row.vendorId) ?? []),
            row,
          ]);
        }
        // A payout is the gross less the cut, and may be negative: a claw-back
        // against the vendor's next period, allowed rather than clamped.
        // ⚠️ `forEach`, never a spread of the `Map`: swc's `loose` spread turns
        // `[...map]` into the iterator's internals, and every run then failed.
        const groups: Array<readonly [string, LedgerLine[]]> = [];
        byVendor.forEach((lines, vendorId) => groups.push([vendorId, lines]));
        const payouts: Record<string, unknown>[] = [];
        // Earlier claw-backs come out of this run's payouts (ADR 0058 §9),
        // read for every vendor at once and marked netted into it in this
        // unit, so none is netted twice.
        const carried = yield* inUnitPromise(() =>
          carriedByVendor(
            db,
            groups.map(([vendorId]) => vendorId),
            session,
          ),
        );
        const nettedIds: string[] = [];
        for (const [vendorId, lines] of groups) {
          // Never empty: a vendor is grouped only by pushing a row onto it.
          const owed = yield* payoutFor(
            vendorId,
            lines as [LedgerLine, ...LedgerLine[]],
          );
          const { amount, netted } = netCarried(
            owed,
            carried.get(vendorId) ?? [],
          );
          nettedIds.push(...netted);
          const payout = new VendorPayout(
            runId,
            vendorId,
            amount,
            owed.currency,
          );
          payout.status = payoutStatusFor(amount);
          payout.id = globalThis.crypto.randomUUID();
          payouts.push({
            ...serializeEntity(VendorPayout, payout),
            id: payout.id,
          });
        }
        if (nettedIds.length > 0) {
          yield* inUnitPromise(() =>
            db
              .collection(VENDOR_PAYOUT_COLLECTION)
              .updateMany(
                { id: { $in: nettedIds }, status: 'carried' },
                { $set: { status: 'netted', nettedIntoRunId: runId } },
                { session },
              ),
          );
        }
        yield* inUnitPromise(() =>
          db
            .collection(VENDOR_PAYOUT_COLLECTION)
            .insertMany(payouts, { session }),
        );
        // A run that owes nobody anything — every payout carried — is paid as
        // it is written: nothing in it is waiting for a transfer.
        const status = runStatusFor(
          payouts.map(payout => payout['status'] as string | undefined),
        );
        yield* inUnitPromise(() =>
          db
            .collection(SETTLEMENT_RUN_COLLECTION)
            .insertOne(runDocument(status), { session }),
        );
        return {
          kind: 'calculated',
          runId,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          payouts: payouts.length,
          entries: rows.length,
        } as const;
      });

    const disburse = (
      session: ClientSession,
      payoutId: string,
      transferReference: string,
      at: Date,
    ) =>
      Effect.gen(function* () {
        const payouts = db.collection(VENDOR_PAYOUT_COLLECTION);
        const moved = yield* inUnitPromise(() =>
          payouts.findOneAndUpdate(
            { id: payoutId, status: 'pending' },
            {
              $set: { status: 'disbursed', transferReference, disbursedAt: at },
            },
            { session, projection: { _id: 0, runId: 1 } },
          ),
        );
        if (moved === null) {
          const exists = yield* inUnitPromise(() =>
            payouts.countDocuments({ id: payoutId }, { session, limit: 1 }),
          );
          return yield* Effect.fail(
            exists === 0
              ? new NotFound({ entity: 'vendor-payout' })
              : new PayoutNotPending({ payoutId }),
          );
        }
        const runId = String(moved['runId']);
        const owed = yield* inUnitPromise(() =>
          payouts.countDocuments(
            { runId, status: 'pending' },
            { session, limit: 1 },
          ),
        );
        if (owed > 0) return { runPaid: false };
        yield* inUnitPromise(() =>
          db
            .collection(SETTLEMENT_RUN_COLLECTION)
            .updateOne(
              { id: runId, status: 'calculated' },
              { $set: { status: 'paid' } },
              { session },
            ),
        );
        return { runPaid: true };
      });

    return Layer.mergeAll(
      // A vendor's balance (#562): the lines the next run would claim for
      // them, over the `vendor_1` index. Outside any unit — a read that takes
      // no claim and writes nothing.
      Layer.succeed(SettlementLedgerTag, {
        unsettledFor: vendorId =>
          promise(() =>
            db
              .collection<LedgerLine>(COMMISSION_ENTRY_COLLECTION)
              .find(
                { vendorId, runId: { $exists: false } },
                {
                  projection: {
                    _id: 0,
                    saleAmount: 1,
                    commissionAmount: 1,
                    currency: 1,
                    collectedBy: 1,
                  },
                },
              )
              .toArray(),
          ),
        carriedFor: vendorId => promise(() => carriedOf(db, vendorId)),
      }),
      // Recording a transfer (ADR 0058 §9): one conditional write on
      // `pending`, and the run paid in the same unit once nothing in it is
      // owed. Claimed on the request's key, so a retry answers the first.
      Layer.succeed(PayoutDisbursementTag, {
        disburse: (payoutId, { transferReference, at, commandId }) =>
          Effect.gen(function* () {
            const outcome = yield* units.run(
              unit =>
                disburse(unit.handle.session, payoutId, transferReference, at),
              {
                ...(commandId === undefined
                  ? {}
                  : { claim: { kind: 'command' as const, commandId } }),
                replay: value => value,
              },
            );
            if (outcome._tag === 'committed') return outcome.value;
            if (outcome._tag === 'aborted')
              return yield* Effect.fail(outcome.reason);
            // A retry of a recorded transfer: what the first one answered.
            return Option.getOrUndefined(outcome.replay) as {
              readonly runPaid: boolean;
            };
          }),
      }),
      Layer.succeed(SaleJoinTag, {
        agreementsFor,
        contribute: (claim, orderId, half) =>
          Effect.map(
            units.run(
              unit =>
                fold(
                  unit.handle.session,
                  orderId,
                  half as Record<string, unknown>,
                ),
              {
                claim: { kind: 'event', ...claim },
              },
            ),
            outcome =>
              outcome._tag === 'committed'
                ? outcome.value
                : ({ kind: 'duplicate' } as FoldOutcome),
          ),
      }),
      Layer.succeed(SettlementRunStoreTag, {
        settleOnce: () =>
          Effect.gen(function* () {
            const oldest = yield* promise(() =>
              db
                .collection<LedgerLine>(COMMISSION_ENTRY_COLLECTION)
                .find({ runId: { $exists: false } })
                .sort({ occurredAt: 1 })
                .limit(1)
                .toArray(),
            );
            const first = oldest[0];
            if (first === undefined) return { kind: 'idle' } as RunOutcome;

            const outcome = yield* units.run(unit =>
              settle(unit.handle.session, first.occurredAt, new Date()),
            );
            // A unit with no claim can only commit or fail.
            const run = (outcome as { readonly value: RunOutcome | undefined })
              .value;
            return run ?? ({ kind: 'idle' } as RunOutcome);
          }),
      }),
    );
  }),
);
