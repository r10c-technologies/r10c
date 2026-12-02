import type { StoreFault } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { ReturnRequest } from '../entities/return-request';
import type { ReturnMode, ReturnRequestStatus } from '../values/return-request';

/** How opening a request went. */
export type ReturnRequestOpening =
  | { readonly _tag: 'opened'; readonly request: ReturnRequest }
  /** One is already open on the order. */
  | { readonly _tag: 'alreadyOpen' };

/** What a decision writes beside the status. */
export interface ReturnRequestDecision {
  readonly status: Exclude<ReturnRequestStatus, 'requested'>;
  readonly at: Date;
  readonly mode?: ReturnMode;
  readonly returnId?: string;
  readonly declineReason?: string;
}

/**
 * The buyer's return requests, in the `order` store
 * ([ADR 0090](../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md)).
 * Every write announces itself in the same unit — `order.return-requested`,
 * `order.return-request-decided` — and every move is one conditional write
 * on the status it leaves, so two decisions racing leave one.
 */
export interface ReturnRequestStore {
  /** Open a request, unless one is already open on the order. */
  readonly open: (
    request: ReturnRequest,
  ) => Effect.Effect<ReturnRequestOpening, StoreFault>;
  readonly get: (
    requestId: string,
  ) => Effect.Effect<ReturnRequest | undefined, StoreFault>;
  /** Every request on these orders, newest first. */
  readonly forOrders: (
    orderIds: readonly string[],
  ) => Effect.Effect<readonly ReturnRequest[], StoreFault>;
  /**
   * Move a request out of `requested`; `undefined` when it was no longer
   * there to move.
   */
  readonly decide: (
    requestId: string,
    decision: ReturnRequestDecision,
  ) => Effect.Effect<ReturnRequest | undefined, StoreFault>;
  /**
   * Put an acceptance back to `requested`: the flow it should have started
   * could not be. `false` when it was no longer accepted.
   */
  readonly reopen: (requestId: string) => Effect.Effect<boolean, StoreFault>;
  /**
   * Mark the accepted request a released return answered as `lapsed`: the
   * return will not go ahead. `false` when no accepted request names it — a
   * return a vendor recorded themselves, or one already lapsed.
   */
  readonly lapse: (
    returnId: string,
    at: Date,
  ) => Effect.Effect<boolean, StoreFault>;
}

export class ReturnRequestStoreTag extends Context.Service<
  ReturnRequestStoreTag,
  ReturnRequestStore
>()('ReturnRequestStoreTag') {}
