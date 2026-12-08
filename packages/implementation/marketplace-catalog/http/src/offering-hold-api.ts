import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  verbEndpoint,
} from '@entifix/business';
import {
  defineEndpoint,
  entityKey,
  implement,
  makeEntityEnvelope,
  readEntityEnvelope,
} from '@entifix/core';
import { shopScopedNarrowing } from '@r10c/business-ts-authz-grants';
import {
  OfferingAlreadyHeld,
  OfferingHold,
  OfferingHoldsTag,
  OfferingNotListed,
  ReleaseOfferingHoldUC,
} from '@r10c/business-ts-marketplace-catalog';
import { Effect, Schema } from 'effect';

const KEY = entityKey(OfferingHold, 'offering-hold');

/**
 * Who reads which holds (ADR 0099): the operator every one, a shop its own by
 * the seller it names — so a shop learns why its offering is off the
 * storefront, and never another shop's.
 */
export const holdNarrowing = shopScopedNarrowing<OfferingHold>('vendorId');

/** Who acted: the verified principal, and now. */
const actorOf = (context: EntityApiContext) => ({
  by: String(context.principal?.userId),
  at: new Date(),
});

const answered = (context: EntityApiContext) => (hold: OfferingHold) =>
  makeEntityEnvelope(OfferingHold, hold, context.links.record(hold.id));

/**
 * Holding is the record's creation: the operator names the offering and
 * why, and everything else — its name, its seller, who and when — is the
 * server's. The projection is marked in the same transaction.
 */
const hold = (request: EntityApiRequest, context: EntityApiContext) =>
  Effect.gen(function* () {
    const incoming = yield* readEntityEnvelope(OfferingHold, request.payload);
    const holds = yield* OfferingHoldsTag;
    return answered(context)(
      yield* holds.hold(
        { offeringId: incoming.offeringId, reason: incoming.reason },
        actorOf(context),
      ),
    );
  });

/** `POST /api/offering-hold/:id/release` — the offering back on the storefront. */
const release = verbEndpoint(ReleaseOfferingHoldUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.map(
      ReleaseOfferingHoldUC.run(String(request.params?.id), actorOf(context)),
      answered(context),
    ),
});

/**
 * `/api/offering-hold` — the operator's holds on published offerings
 * (ADR 0099). Created, never edited: a hold is lifted by its own verb, and a
 * later hold is a new record, so the history says what was decided and when.
 */
export const offeringHoldApi = defineEntityApi(OfferingHold, KEY, {
  verbs: ['list', 'get', 'create'],
  guard: { kind: 'permission' },
  narrowing: holdNarrowing,
  override: {
    create: {
      errors: [OfferingNotListed, OfferingAlreadyHeld],
      handler: hold,
    },
  },
  useCases: [release],
});

/**
 * `GET /api/held-offering?ids=a,b` — which of these offerings a hold is in
 * force on. **Public**, as the storefront's own `404` on a held product is:
 * it answers ids only, never a reason or who held it. What the checkout's
 * coordinator refuses a held line by (ADR 0099).
 */
const heldEndpoint = defineEndpoint({
  name: 'held-offering',
  method: 'GET',
  path: '/api/held-offering',
  query: { ids: Schema.optionalKey(Schema.String) },
  success: Schema.Struct({ ids: Schema.Array(Schema.String) }),
  errors: [],
  guard: { kind: 'public' },
});

export const heldOfferingEndpoints = [
  implement(heldEndpoint, ({ query }) =>
    Effect.gen(function* () {
      const ids = (query.ids ?? '').split(',').filter(id => id !== '');
      const held = yield* (yield* OfferingHoldsTag).heldAmong(ids);
      return { ids: [...held] };
    }),
  ),
] as const;
