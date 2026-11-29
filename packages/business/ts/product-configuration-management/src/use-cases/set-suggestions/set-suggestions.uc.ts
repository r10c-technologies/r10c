import { permissionForUseCase } from '@entifix/authz';
import { EntityRepositoryFactoryTag } from '@entifix/business';
import { type EntityId, isFailure, NotFound, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { ProductOffering } from '../../entities/product-offering';
import { OfferingCatalogTag } from '../../ports/offering-catalog';
import {
  type SuggestionProblem,
  SuggestionsInvalid,
  suggestionsShapeRefusal,
} from '../../values/suggestions';
import { OfferingChanged } from '../offering-flows/offering-flows';

/**
 * What `set-suggestions` accepts: the companions, in the order the vendor
 * wants them shown, or none — which clears them — and the revision the vendor
 * read (ADR 0079 §4).
 */
export const SuggestionsPayload = Schema.Struct({
  offeringIds: Schema.Array(Schema.String),
  revision: Schema.optional(Schema.Int),
});

export type SuggestionsPayload = typeof SuggestionsPayload.Type;

/**
 * Suggest what to buy with an offering
 * ([ADR 0087](../../../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md)):
 * up to four of the vendor's other offerings, shown before anything the
 * marketplace learned from orders. A suggestion is no price and no stock
 * rule, so a kit, a variant and a presentation may each suggest and be
 * suggested. Effective at the next publication, which copies the ones still
 * on sale.
 */
@useCase({
  entity: ProductOffering,
  key: 'set-suggestions',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:product-offering.useCases.setSuggestions',
  payload: SuggestionsPayload,
  // The back office's offering page opens this form to pick the companions;
  // a surface that holds no such form does not offer the verb.
  form: 'suggestions',
  errors: [NotFound, SuggestionsInvalid, OfferingChanged],
})
export class SetSuggestionsUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: SuggestionsPayload;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const offerings = yield* factory.for(ProductOffering, {
        organizationId: input.organizationId,
      });
      const offering = yield* offerings.get<ProductOffering>(input.id);
      const id = String(offering.id);
      const ids = [...input.payload.offeringIds];
      const refuse = (problem: SuggestionProblem) =>
        new SuggestionsInvalid({ problem });

      const shape = suggestionsShapeRefusal(id, ids);
      if (shape !== undefined) return yield* refuse(shape);
      // The tenant catalog is the vendor's own: another vendor's offering is
      // simply not in it.
      for (const companion of ids)
        yield* offerings
          .get<ProductOffering>(companion)
          .pipe(
            Effect.catchIf(
              failure => isFailure(failure) && failure.category === 'notFound',
              () => Effect.fail(refuse('missing')),
            ),
          );

      const read =
        input.payload.revision === undefined
          ? offering.revision
          : input.payload.revision;
      Object.assign(offering, {
        suggestedOfferingIds: ids.length === 0 ? undefined : ids,
        revision: read,
      });
      const catalog = yield* OfferingCatalogTag;
      const outcome = yield* catalog.setSuggestions(
        input.organizationId,
        offering,
      );
      if (outcome === 'changed') return yield* new OfferingChanged({ id });
      // The write moved the revision; answer the one now stored, so a form
      // that reloads from this answer saves against it.
      offering.revision = (read ?? 0) + 1;
      return offering;
    });
  }
}

/**
 * The permission this use case derives. Import it; never retype the verb — the
 * source scan checks this against the grant table.
 */
export const SET_SUGGESTIONS = permissionForUseCase(SetSuggestionsUC);
