import type { EntifixFailure, NotFound, TechnicalFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { CrossingAlreadyOpen } from '../errors';
import type { CrossingEnding, CrossingMode } from '../values/crossing';

/** Everything an opened crossing records, decided before the store is touched. */
export interface CrossingOpening {
  readonly id: string;
  readonly operatorUserId: string;
  readonly operatorName: string;
  readonly organizationId: string;
  readonly reason: string;
  readonly mode: CrossingMode;
  readonly startedAt: Date;
  readonly endsAt: Date;
  /**
   * The operator session it was opened from. Unique: the record is the claim
   * that one session opens one crossing.
   */
  readonly fromSessionId: string;
}

/** A shop as a crossing into it needs to know it. */
export interface ShopStanding {
  readonly open: boolean;
  readonly entitlements: readonly string[];
}

/** An open crossing, with the session it holds once that was minted. */
export interface OpenCrossing {
  readonly id: string;
  readonly sessionId?: string;
}

/**
 * Where operator crossings are recorded (ADR 0012) — the `auth` store, beside
 * the organizations a crossing is checked against.
 *
 * ⚠️ **The record comes first.** `record` writes the crossing before any
 * session exists, and `attach` names the session afterwards; a mint that
 * fails between the two leaves a record of an access that did not happen,
 * which is the side to err on.
 *
 * ⚠️ **Every end is one conditional write on `open`.** An operator leaving,
 * the sweep closing it and a suspension ending it can race; exactly one
 * stamps how it ended.
 */
export class CrossingStoreTag extends Context.Service<
  CrossingStoreTag,
  {
    /**
     * Whether the shop is open — neither suspended nor archived — and the
     * modules it has, which an acting session carries as its own; `NotFound`
     * when there is no such shop.
     */
    readonly standing: (
      organizationId: string,
    ) => Effect.Effect<ShopStanding, NotFound | TechnicalFailure>;
    /**
     * Write the crossing, `open`, with no session yet; `CrossingAlreadyOpen`
     * when its session already opened one.
     */
    readonly record: (
      opening: CrossingOpening,
    ) => Effect.Effect<void, CrossingAlreadyOpen | EntifixFailure>;
    /** Name the session a recorded crossing opened. */
    readonly attach: (
      crossingId: string,
      sessionId: string,
    ) => Effect.Effect<void, EntifixFailure>;
    /**
     * End an open crossing, stamping when and how. Answers the session it
     * held, or `undefined` when it was not open — ended already, or never
     * recorded.
     */
    readonly end: (
      crossingId: string,
      endedBy: CrossingEnding,
      at: Date,
    ) => Effect.Effect<OpenCrossing | undefined, EntifixFailure>;
    /**
     * Whether a crossing still holds: open, not past its end, and into a shop
     * still open — what a refresh asks of an acting session instead of a
     * membership.
     */
    readonly isLive: (
      crossingId: string,
      now: Date,
    ) => Effect.Effect<boolean, TechnicalFailure>;
    /** End every open crossing into one shop, answering the sessions they held. */
    readonly endInto: (
      organizationId: string,
      endedBy: CrossingEnding,
      at: Date,
    ) => Effect.Effect<readonly OpenCrossing[], EntifixFailure>;
    /** Close every open crossing past its end, as ended by `expiry`; how many. */
    readonly expireDue: (now: Date) => Effect.Effect<number, EntifixFailure>;
  }
>()('@r10c/authn/CrossingStore') {}

/** How long a crossing may last, in minutes: the `auth.crossingMaxMinutes` row. */
export class CrossingMaxMinutesTag extends Context.Service<
  CrossingMaxMinutesTag,
  number
>()('@r10c/authn/CrossingMaxMinutes') {}
