import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  verbEndpoint,
} from '@entifix/business';
import { entityKey } from '@entifix/core';
import {
  ActCrossingUC,
  Crossing,
  CrossingCallerTag,
  type CrossingPayload,
  EndCrossingUC,
  OpenCrossingUC,
} from '@r10c/business-ts-authn';
import { shopScopedNarrowing } from '@r10c/business-ts-authz-grants';
import { Effect } from 'effect';

import { asString, bodyOf, principalOf } from './request-body.js';
import { sessionAnswer } from './session-answer.js';

/** The verified caller a crossing verb is run for. */
const callerOf = (context: EntityApiContext) => ({
  sessionId: principalOf(context).sessionId,
});

/**
 * The request body, read leniently: a missing or mistyped member arrives as
 * a value the use case refuses with the member it names, never as a schema
 * error that cannot say which field a person got wrong.
 */
const payloadOf = (request: EntityApiRequest): CrossingPayload => {
  const body = bodyOf(request.payload);
  return {
    organizationId: asString(body['organizationId']) ?? '',
    reason: asString(body['reason']) ?? '',
    minutes: typeof body['minutes'] === 'number' ? body['minutes'] : Number.NaN,
  };
};

/**
 * `POST /api/crossing/open` and `/act` — an operator goes into one shop
 * (ADR 0012). The answer is the sign-in's own shape, the crossing's session
 * and its token, so the Next app sets the cookies from it as after a switch.
 */
const opening = (uc: typeof OpenCrossingUC | typeof ActCrossingUC) =>
  verbEndpoint(uc, {
    guard: { kind: 'permission' },
    handler: (request: EntityApiRequest, context: EntityApiContext) =>
      uc.run({ payload: payloadOf(request) }).pipe(
        Effect.flatMap(({ crossingId, session }) =>
          Effect.map(sessionAnswer(session), answer => ({
            ...answer,
            crossingId,
          })),
        ),
        Effect.provideService(CrossingCallerTag, callerOf(context)),
      ),
  });

/** `POST /api/crossing/end` — leave the crossing, and get your session back. */
const end = verbEndpoint(EndCrossingUC, {
  guard: { kind: 'permission' },
  handler: (_request: EntityApiRequest, context: EntityApiContext) =>
    EndCrossingUC.run().pipe(
      Effect.flatMap(sessionAnswer),
      Effect.provideService(CrossingCallerTag, callerOf(context)),
    ),
});

/**
 * An operator's crossings (ADR 0012): opened and ended only by their verbs,
 * never saved, and read narrowed — the operator reads every one, a shop's
 * admin only the crossings into their own shop.
 */
export const crossingApi = defineEntityApi(
  Crossing,
  entityKey(Crossing, 'crossing'),
  {
    verbs: ['list', 'get'],
    guard: { kind: 'permission' },
    narrowing: shopScopedNarrowing<Crossing>('organizationId'),
    useCases: [opening(OpenCrossingUC), opening(ActCrossingUC), end],
  },
);
