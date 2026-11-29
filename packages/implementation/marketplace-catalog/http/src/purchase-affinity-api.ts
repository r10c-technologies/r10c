import { defineEndpoint, implement } from '@entifix/core';
import { learnedCompanions } from '@r10c/business-ts-marketplace-catalog';
import { Effect, Schema } from 'effect';

/**
 * `GET /api/purchase-affinity/:offeringId` — what buyers bought together with
 * an offering, as ids, most often first and only above the configured
 * threshold
 * ([ADR 0087](../../../../../docs/adr/0087-a-suggestion-is-authored-or-learned.md) §5).
 * **Public**, as the published catalog it ranks is: the storefront and the
 * till read it with no session. A count never leaves the service.
 */
const companionsEndpoint = defineEndpoint({
  name: 'purchase-affinity',
  method: 'GET',
  path: '/api/purchase-affinity/:offeringId',
  params: { offeringId: Schema.String },
  success: Schema.Struct({ items: Schema.Array(Schema.String) }),
  errors: [],
  guard: { kind: 'public' },
});

export const purchaseAffinityEndpoints = [
  implement(companionsEndpoint, ({ params }) =>
    Effect.map(learnedCompanions(params.offeringId), items => ({
      items: [...items],
    })),
  ),
] as const;
