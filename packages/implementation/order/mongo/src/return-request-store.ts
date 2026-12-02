import {
  deserializeSingleEntity,
  envelopeEntityName,
  serializeEntity,
  Unavailable,
} from '@entifix/core';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  drainOutboxNow,
  mongoUnitFault,
  MongoUnitOfWorkTag,
} from '@entifix/mongo/transactions';
import {
  EventBusTag,
  EventSourceTag,
  OutboxMaxAttempts,
} from '@entifix/transactions';
import {
  ORDER_RETURN_REQUEST_DECIDED,
  ORDER_RETURN_REQUESTED,
  orderAudience,
} from '@r10c/business-ts-order-contracts';
import {
  CheckoutGroup,
  ReturnRequest,
  type ReturnRequestDecision,
  type ReturnRequestOpening,
  ReturnRequestStoreTag,
} from '@r10c/business-ts-order-management';
import { Effect, Layer } from 'effect';
import type { ClientSession, Db } from 'mongodb';

export const RETURN_REQUEST_COLLECTION = envelopeEntityName(ReturnRequest);
const GROUP_COLLECTION = envelopeEntityName(CheckoutGroup);

/**
 * The member that makes "one open request per order" a property of the
 * store: held only while a request is `requested`, under a unique index that
 * covers only the documents holding it, and never part of the record.
 */
const OPEN_KEY = 'openOrderId';

const WITHOUT_ID = { projection: { _id: 0, [OPEN_KEY]: 0 } } as const;

const storeUnavailable = () => new Unavailable({ dependency: 'mongo' });

/** A second open request for the order, refused by the index. */
class AlreadyOpen {
  readonly _tag = 'AlreadyOpen';
}

export const ensureReturnRequestIndexes = (db: Db) =>
  Effect.tryPromise({
    try: async () => {
      const requests = db.collection(RETURN_REQUEST_COLLECTION);
      await requests.createIndex({ id: 1 }, { name: 'id_1', unique: true });
      await requests.createIndex(
        { [OPEN_KEY]: 1 },
        {
          name: `${OPEN_KEY}_1`,
          unique: true,
          partialFilterExpression: { [OPEN_KEY]: { $exists: true } },
        },
      );
      // A released return lapses the request that answered it.
      await requests.createIndex({ returnId: 1 }, { name: 'returnId_1' });
      await requests.createIndex(
        { orderId: 1, requestedAt: -1 },
        { name: 'orderId_1_requestedAt_-1' },
      );
      // The vendor's worklist: their open requests, newest first.
      await requests.createIndex(
        { vendorId: 1, status: 1, requestedAt: -1 },
        { name: 'vendorId_1_status_1_requestedAt_-1' },
      );
    },
    catch: storeUnavailable,
  });

/**
 * The buyer's return requests in the `order` store
 * ([ADR 0090](../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md)).
 * Each write announces itself from the same unit, to the vendor and to the
 * buyer's open receipt, and drains the moment it commits.
 */
export const MongoReturnRequestStoreLayer = Layer.effect(
  ReturnRequestStoreTag,
  Effect.gen(function* () {
    const db = yield* MongoDatabaseTag;
    const units = yield* MongoUnitOfWorkTag;
    const bus = yield* EventBusTag;
    const maxAttempts = yield* OutboxMaxAttempts;
    const source = yield* EventSourceTag;
    const requests = db.collection(RETURN_REQUEST_COLLECTION);

    yield* ensureReturnRequestIndexes(db);

    const afterCommit = drainOutboxNow(db).pipe(
      Effect.provideService(EventBusTag, bus),
      Effect.provideService(OutboxMaxAttempts, maxAttempts),
    );

    const revive = (document: unknown) =>
      deserializeSingleEntity(ReturnRequest, document).pipe(
        Effect.mapError(storeUnavailable),
        Effect.map(read => read as ReturnRequest),
      );

    /** The event a write leaves, to the vendor and the buyer's receipt. */
    const announce = (
      handle: Db,
      session: ClientSession,
      name: typeof ORDER_RETURN_REQUESTED | typeof ORDER_RETURN_REQUEST_DECIDED,
      request: ReturnRequest,
    ) =>
      Effect.map(
        Effect.tryPromise({
          try: () =>
            handle
              .collection(GROUP_COLLECTION)
              .findOne(
                { id: request.groupId },
                { projection: { _id: 0, cancelDigest: 1 }, session },
              ),
          catch: mongoUnitFault,
        }),
        group => {
          const id = String(request.id);
          const digest = group?.['cancelDigest'];
          return {
            name,
            id: `${id}:${String(request.version)}`,
            source,
            at: new Date().toISOString(),
            correlationId: request.orderId,
            aggregate: { type: 'return-request', id },
            version: request.version,
            audience: orderAudience(
              request,
              typeof digest === 'string' ? digest : undefined,
            ),
            data: {
              id,
              orderId: request.orderId,
              orderNumber: request.orderNumber,
              vendorId: request.vendorId,
              groupId: request.groupId,
              status: request.status,
              reason: request.reason,
              ...(request.mode === undefined ? {} : { mode: request.mode }),
              ...(request.returnId === undefined
                ? {}
                : { returnId: request.returnId }),
            },
          };
        },
      );

    /** `requested → status`, or back, as one conditional write and its event. */
    const move = (
      which: Record<string, unknown>,
      from: string,
      update: Record<string, unknown>,
    ) =>
      Effect.gen(function* () {
        const outcome = yield* units.run(
          unit =>
            Effect.gen(function* () {
              const { db: handle, session } = unit.handle;
              const moved = yield* Effect.tryPromise({
                try: () =>
                  handle
                    .collection(RETURN_REQUEST_COLLECTION)
                    .findOneAndUpdate(
                      { ...which, status: from },
                      { ...update, $inc: { version: 1 } },
                      { returnDocument: 'after', ...WITHOUT_ID, session },
                    ),
                // Reopening onto an order that opened another request since.
                catch: error =>
                  (error as { code?: number }).code === 11000
                    ? new AlreadyOpen()
                    : mongoUnitFault(error),
              });
              if (moved === null) return undefined;
              const request = yield* revive(moved);
              unit.emit(
                yield* announce(
                  handle,
                  session,
                  ORDER_RETURN_REQUEST_DECIDED,
                  request,
                ),
              );
              return request;
            }),
          { afterCommit },
        );
        if (outcome._tag === 'committed') return outcome.value;
        if (outcome._tag === 'aborted') return undefined;
        return yield* Effect.fail(storeUnavailable());
      });

    const get = (requestId: string) =>
      Effect.tryPromise({
        try: () => requests.findOne({ id: requestId }, WITHOUT_ID),
        catch: storeUnavailable,
      }).pipe(
        Effect.flatMap(document =>
          document === null ? Effect.succeed(undefined) : revive(document),
        ),
      );

    return {
      open: request =>
        Effect.gen(function* () {
          const opened = Object.assign(request, {
            status: 'requested',
            version: 1,
          }) as ReturnRequest;
          const outcome = yield* units.run(
            unit =>
              Effect.gen(function* () {
                const { db: handle, session } = unit.handle;
                yield* Effect.tryPromise({
                  try: () =>
                    handle.collection(RETURN_REQUEST_COLLECTION).insertOne(
                      {
                        ...serializeEntity(ReturnRequest, opened),
                        id: opened.id,
                        [OPEN_KEY]: opened.orderId,
                      },
                      { session },
                    ),
                  catch: error =>
                    (error as { code?: number }).code === 11000
                      ? new AlreadyOpen()
                      : mongoUnitFault(error),
                });
                unit.emit(
                  yield* announce(
                    handle,
                    session,
                    ORDER_RETURN_REQUESTED,
                    opened,
                  ),
                );
              }),
            { afterCommit },
          );
          if (outcome._tag === 'committed')
            return { _tag: 'opened', request: opened } as ReturnRequestOpening;
          if (outcome._tag === 'aborted')
            return { _tag: 'alreadyOpen' } as ReturnRequestOpening;
          return yield* Effect.fail(storeUnavailable());
        }),

      get,

      forOrders: orderIds =>
        orderIds.length === 0
          ? Effect.succeed([])
          : Effect.tryPromise({
              try: () =>
                requests
                  .find({ orderId: { $in: [...orderIds] } }, WITHOUT_ID)
                  .sort({ requestedAt: -1 })
                  .toArray(),
              catch: storeUnavailable,
            }).pipe(
              Effect.flatMap(documents => Effect.forEach(documents, revive)),
            ),

      decide: (requestId, decision: ReturnRequestDecision) =>
        move({ id: requestId }, 'requested', {
          $set: {
            status: decision.status,
            decidedAt: decision.at,
            ...(decision.mode === undefined ? {} : { mode: decision.mode }),
            ...(decision.returnId === undefined
              ? {}
              : { returnId: decision.returnId }),
            ...(decision.declineReason === undefined
              ? {}
              : { declineReason: decision.declineReason }),
          },
          $unset: { [OPEN_KEY]: '' },
        }),

      reopen: requestId =>
        Effect.gen(function* () {
          const request = yield* get(requestId);
          if (request === undefined) return false;
          // Open again only if no other request opened on the order since.
          const reopened = yield* move({ id: requestId }, 'accepted', {
            $set: { status: 'requested', [OPEN_KEY]: request.orderId },
            $unset: { mode: '', returnId: '', decidedAt: '' },
          });
          return reopened !== undefined;
        }),

      lapse: (returnId, at) =>
        Effect.map(
          move({ returnId }, 'accepted', {
            $set: { status: 'lapsed', decidedAt: at },
          }),
          lapsed => lapsed !== undefined,
        ),
    };
  }),
);
