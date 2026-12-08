import { NotFound, useCase } from '@entifix/core';
import { Effect } from 'effect';

import { OfferingHold } from '../../entities/offering-hold';
import { HoldNotInForce } from '../../failures';
import { type HoldActor, OfferingHoldsTag } from '../../ports/offering-holds';

/**
 * The operator lets a held offering back onto the storefront (ADR 0099).
 * The record stays, released, as the history of the decision; a later hold
 * is a new record.
 */
@useCase({
  entity: OfferingHold,
  key: 'release',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:offering-hold.useCases.release',
  // Offered only on a hold in force (entifix 0029); the store refuses one
  // a racing release got to first.
  availableWhen: { member: 'status', in: ['held'] },
  errors: [NotFound, HoldNotInForce],
})
export class ReleaseOfferingHoldUC {
  static run(holdId: string, actor: HoldActor) {
    return Effect.flatMap(OfferingHoldsTag, holds =>
      holds.release(holdId, actor),
    );
  }
}
