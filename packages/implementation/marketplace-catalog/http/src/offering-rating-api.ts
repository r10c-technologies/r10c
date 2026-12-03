import { defineEndpoint, implement } from '@entifix/core';
import { offeringRatings } from '@r10c/business-ts-marketplace-catalog';
import { Effect, Schema } from 'effect';

/**
 * `GET /api/offering-rating?ids=a,b` — how buyers rated these offerings, each
 * only once rated often enough
 * ([ADR 0094](../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * **Public**, as the catalog it describes is: the storefront reads it with no
 * session, and an answer names no buyer and no order.
 */
const ratingsEndpoint = defineEndpoint({
  name: 'offering-rating',
  method: 'GET',
  path: '/api/offering-rating',
  query: { ids: Schema.optionalKey(Schema.String) },
  success: Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        offeringId: Schema.String,
        average: Schema.Number,
        count: Schema.Number,
      }),
    ),
  }),
  errors: [],
  guard: { kind: 'public' },
});

export const offeringRatingEndpoints = [
  implement(ratingsEndpoint, ({ query }) =>
    Effect.map(offeringRatings((query.ids ?? '').split(',')), items => ({
      items: [...items],
    })),
  ),
] as const;
