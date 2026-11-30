import type { StoreFailure, StoreFault } from '@entifix/core';
import type { OrderOfferings } from '@r10c/business-ts-order-contracts';
import { Context, type Effect } from 'effect';

/** The inbox claim a fold runs under: the consumer and the message id. */
export interface AffinityClaim {
  readonly consumer: string;
  readonly eventId: string;
}

/**
 * What folding a placed order did: `recorded` its lines, to count once it is
 * paid; `counted` its pairs, its payment having arrived first;
 * `cancelledFirst` — its cancellation arrived first, so nothing is counted;
 * `duplicate` — this message, or this order, was already folded.
 */
export type PlacedFold =
  'recorded' | 'counted' | 'cancelledFirst' | 'duplicate';

/**
 * What folding an order's payment did: `counted` its pairs; `awaitingLines` —
 * it arrived before the placement that names them; `cancelledFirst`;
 * `duplicate`.
 */
export type PaidFold =
  'counted' | 'awaitingLines' | 'cancelledFirst' | 'duplicate';

/**
 * What folding a cancelled order did: `uncounted` the pairs its payment
 * counted; `tombstoned` — nothing was counted, and nothing will be;
 * `duplicate` — already folded.
 */
export type CancelledFold = 'uncounted' | 'tombstoned' | 'duplicate';

/** How a read of one offering's learned companions is bounded. */
export interface CompanionQuery {
  /** The fewest orders a pair must appear in to be answered. */
  readonly minOrders: number;
  /** The most ids answered. */
  readonly limit: number;
}

/**
 * The `purchase-affinity` store: how often two of one vendor's offerings were
 * bought — placed **and paid** — in one order
 * ([ADR 0087](../../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md)).
 *
 * An implementation must count each order once however often its messages
 * are delivered, in whichever order the three arrive, and under concurrency —
 * never by reading a count and writing it back (ADR 0010). It holds no buyer
 * data, and a count never leaves it.
 */
export interface PurchaseAffinity {
  /** An order's lines: counted once the order is paid, or already was. */
  readonly placed: (
    claim: AffinityClaim,
    order: OrderOfferings,
  ) => Effect.Effect<PlacedFold, StoreFailure>;
  /**
   * An order paid for — captured, or confirmed by its seller. A checkout
   * that never reached its pivot is never paid, so an order it placed and
   * then deleted is never counted (ADR 0087 §4).
   */
  readonly paid: (
    claim: AffinityClaim,
    orderId: string,
  ) => Effect.Effect<PaidFold, StoreFailure>;
  readonly cancelled: (
    claim: AffinityClaim,
    orderId: string,
  ) => Effect.Effect<CancelledFold, StoreFailure>;
  /**
   * The offerings bought with `offeringId` in at least `minOrders` orders,
   * most often first, at most `limit`.
   */
  readonly companionsOf: (
    offeringId: string,
    query: CompanionQuery,
  ) => Effect.Effect<readonly string[], StoreFault>;
}

export class PurchaseAffinityTag extends Context.Service<
  PurchaseAffinityTag,
  PurchaseAffinity
>()('PurchaseAffinityTag') {}

/**
 * The unordered pairs one order holds, each once: what a placement adds one
 * to and a cancellation takes one from. An order of one offering holds none.
 */
export const pairsOf = (
  offeringIds: readonly string[],
): readonly (readonly [string, string])[] => {
  const ids = offeringIds.filter((id, at) => offeringIds.indexOf(id) === at);
  const pairs: (readonly [string, string])[] = [];
  for (let first = 0; first < ids.length; first += 1)
    for (let second = first + 1; second < ids.length; second += 1)
      pairs.push([ids[first] as string, ids[second] as string]);
  return pairs;
};

/**
 * The fewest orders a learned pair must appear in to be shown — the
 * `marketplace / affinityMinOrders` configuration row (ADR 0087 §5). A pair
 * seen once would tell anyone reading a product page what one buyer bought.
 */
export class AffinityMinOrdersTag extends Context.Service<
  AffinityMinOrdersTag,
  number
>()('AffinityMinOrdersTag') {}

/** The most learned companions one read answers. */
export const COMPANIONS_LIMIT = 8;
