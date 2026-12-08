import type { NotFound, StoreFailure, TechnicalFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { OfferingHold } from '../entities/offering-hold';
import type {
  HoldNotInForce,
  OfferingAlreadyHeld,
  OfferingNotListed,
} from '../failures';

/** Who acted, and when. */
export interface HoldActor {
  readonly by: string;
  readonly at: Date;
}

/**
 * The operator's holds on published offerings (ADR 0099), and the
 * projection's `operatorHeld` written with each: a hold and its mark commit
 * together, so the storefront hides exactly what is held.
 */
export interface OfferingHolds {
  /** Holds a listed offering, copying its name and seller onto the record. */
  readonly hold: (
    input: { readonly offeringId: string; readonly reason: string },
    actor: HoldActor,
  ) => Effect.Effect<
    OfferingHold,
    OfferingNotListed | OfferingAlreadyHeld | StoreFailure
  >;
  /** Releases a hold still in force, and shows its offering again. */
  readonly release: (
    holdId: string,
    actor: HoldActor,
  ) => Effect.Effect<OfferingHold, NotFound | HoldNotInForce | StoreFailure>;
  /** Which of these offerings a hold is in force on. */
  readonly heldAmong: (
    offeringIds: readonly string[],
  ) => Effect.Effect<readonly string[], TechnicalFailure>;
}

export class OfferingHoldsTag extends Context.Service<
  OfferingHoldsTag,
  OfferingHolds
>()('OfferingHoldsTag') {}
