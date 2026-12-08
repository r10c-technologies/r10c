import { permissionForEntity, permissionForUseCase } from '@entifix/authz';
import { type SessionRecord, SessionStoreTag } from '@entifix/business';
import { NotFound, useCase } from '@entifix/core';
import { Context, Effect, Schema } from 'effect';

import { Crossing } from '../../entities/crossing';
import {
  CrossingAlreadyOpen,
  CrossingNotFromOperator,
  CrossingShopClosed,
  CrossingTooLong,
  InvalidCrossing,
  NotCrossing,
} from '../../errors';
import {
  CrossingMaxMinutesTag,
  CrossingStoreTag,
  SessionScopeResolverTag,
} from '../../repository';
import {
  ACTING_ATTRIBUTE,
  actingOf,
  type CrossingEnding,
  type CrossingMode,
} from '../../values';
import {
  remainingSecondsOf,
  reopenSession,
  secondsUntil,
} from '../switch-organization/reopen-session';

/**
 * The session attribute a crossing keeps the operator's own ceiling in, so
 * ending it gives back the session they had rather than what was left of the
 * crossing's. Session state only: it is never signed into a token.
 */
export const CROSSING_RETURN_ATTRIBUTE = 'crossingReturnsUntil';

/** The party role a crossing starts from: platform staff, and nobody else. */
const OPERATOR = 'operator';

/** Who asks, as their verified session names them. */
export interface CrossingCaller {
  readonly sessionId: string;
}

/** The operator's name as the shop will read it, off their own session. */
const operatorNameOf = (session: SessionRecord): string => {
  const name = session.attributes['displayName'];
  return typeof name === 'string' && name !== ''
    ? name
    : String(session.userId);
};

/** Input tag: the caller, provided per request by the composition. */
export class CrossingCallerTag extends Context.Service<
  CrossingCallerTag,
  CrossingCaller
>()('@r10c/authn/CrossingCaller') {}

/** What `open` and `act` accept: which shop, why, and for how long. */
export const CrossingPayload = Schema.Struct({
  organizationId: Schema.String,
  reason: Schema.String,
  minutes: Schema.Number,
});
export type CrossingPayload = typeof CrossingPayload.Type;

const withoutCrossing = (attributes: Readonly<Record<string, unknown>>) => {
  const {
    [ACTING_ATTRIBUTE]: _acting,
    [CROSSING_RETURN_ATTRIBUTE]: _returns,
    ...rest
  } = attributes;
  return rest;
};

/**
 * Open a crossing in `mode` (ADR 0012): check, record, then mint.
 *
 * ⚠️ **The record is written before the session exists.** A mint that fails
 * after it leaves a record of an access that did not happen — the side to err
 * on; the reverse, an access nobody recorded, is the one this ADR exists to
 * make impossible.
 *
 * The new session acts for the shop with the shop's own entitlements, keeps
 * the operator's roles and `partyRole`, and carries the acting mark the token
 * is signed with (entifix ADR 0039). It lasts the crossing's minutes, never
 * past the operator's own session, whose ceiling it keeps to give back.
 */
const cross = (
  mode: CrossingMode,
  payload: CrossingPayload,
  newId: () => string = () => crypto.randomUUID(),
) =>
  Effect.gen(function* () {
    const caller = yield* CrossingCallerTag;
    const sessions = yield* SessionStoreTag;
    const current = yield* sessions.read(caller.sessionId);
    if (
      current.partyRole !== OPERATOR ||
      current.activeOrganizationId !== undefined ||
      actingOf(current.attributes) !== undefined
    ) {
      return yield* new CrossingNotFromOperator();
    }

    const reason = payload.reason.trim();
    if (reason === '') {
      return yield* new InvalidCrossing({ field: 'reason' });
    }
    if (!Number.isInteger(payload.minutes) || payload.minutes <= 0) {
      return yield* new InvalidCrossing({ field: 'minutes' });
    }
    const maxMinutes = yield* CrossingMaxMinutesTag;
    if (payload.minutes > maxMinutes) {
      return yield* new CrossingTooLong({ maxMinutes });
    }

    const store = yield* CrossingStoreTag;
    const shop = yield* store.standing(payload.organizationId);
    if (!shop.open) return yield* new CrossingShopClosed();

    const lifetime = Math.min(
      payload.minutes * 60,
      remainingSecondsOf(current),
    );
    const startedAt = new Date();
    const endsAt = new Date(startedAt.getTime() + lifetime * 1000);
    const crossingId = newId();
    yield* store.record({
      id: crossingId,
      operatorUserId: String(current.userId),
      operatorName: operatorNameOf(current),
      organizationId: payload.organizationId,
      reason,
      mode,
      startedAt,
      endsAt,
      fromSessionId: current.sessionId,
    });

    const session = yield* reopenSession(
      current,
      {
        roles: current.roles,
        attributes: {
          ...current.attributes,
          [ACTING_ATTRIBUTE]: {
            id: crossingId,
            mode,
            endsAt: Math.floor(endsAt.getTime() / 1000),
          },
          [CROSSING_RETURN_ATTRIBUTE]: current.absoluteExpiresAt,
        },
        activeOrganizationId: payload.organizationId,
        partyRole: current.partyRole,
        partyId: current.partyId,
        entitlements: shop.entitlements,
      },
      lifetime,
    );
    yield* store.attach(crossingId, session.sessionId);
    return { crossingId, session };
  });

const CROSSING_ERRORS = [
  CrossingAlreadyOpen,
  CrossingNotFromOperator,
  CrossingShopClosed,
  CrossingTooLong,
  InvalidCrossing,
  NotFound,
] as const;

/**
 * An operator looks inside one shop, changing nothing (ADR 0012): a `read`
 * crossing. Every write is refused while it lasts — by the policy, on every
 * service — except the verb that ends it.
 */
@useCase({
  entity: Crossing,
  key: 'open',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:crossing.useCases.open',
  payload: CrossingPayload,
  form: 'crossing-opening',
  errors: [...CROSSING_ERRORS],
})
export class OpenCrossingUC {
  static run(input: {
    readonly payload: CrossingPayload;
    readonly newId?: () => string;
  }) {
    return cross('read', input.payload, input.newId);
  }
}

/**
 * An operator acts inside one shop, writes included (ADR 0012): an `act`
 * crossing. Its own verb, so its own grant — named on no role, reached only
 * through `super-admin`'s wildcard — and recorded exactly as a `read` one.
 */
@useCase({
  entity: Crossing,
  key: 'act',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:crossing.useCases.act',
  payload: CrossingPayload,
  form: 'crossing-opening',
  errors: [...CROSSING_ERRORS],
})
export class ActCrossingUC {
  static run(input: {
    readonly payload: CrossingPayload;
    readonly newId?: () => string;
  }) {
    return cross('act', input.payload, input.newId);
  }
}

/**
 * Leave the crossing this session is (ADR 0012): stamp it ended by the
 * operator, and give them back the session they came from — their own scope,
 * their own ceiling. A crossing the sweep or a suspension already ended is
 * left as stamped; the operator still gets their session back.
 */
@useCase({
  entity: Crossing,
  key: 'end',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:crossing.useCases.end',
  errors: [NotCrossing],
})
export class EndCrossingUC {
  static run() {
    return Effect.gen(function* () {
      const caller = yield* CrossingCallerTag;
      const sessions = yield* SessionStoreTag;
      const current = yield* sessions.read(caller.sessionId);
      const acting = actingOf(current.attributes);
      if (acting === undefined) return yield* new NotCrossing();

      const store = yield* CrossingStoreTag;
      const scopes = yield* SessionScopeResolverTag;
      const [, scope] = yield* Effect.all(
        [
          store.end(acting.id, 'operator', new Date()),
          scopes.forUser(String(current.userId)),
        ],
        { concurrency: 'unbounded' },
      );
      const returnsUntil = String(
        current.attributes[CROSSING_RETURN_ATTRIBUTE],
      );
      const remaining = Number.isNaN(Date.parse(returnsUntil))
        ? remainingSecondsOf(current)
        : secondsUntil(returnsUntil, 1);
      return yield* reopenSession(
        current,
        {
          roles: current.roles,
          attributes: withoutCrossing(current.attributes),
          activeOrganizationId: scope.organizationId,
          partyRole: scope.partyRole,
          partyId: scope.partyId,
          entitlements: scope.entitlements,
        },
        remaining,
      );
    });
  }
}

/**
 * End every open crossing into a shop, and the sessions they hold — what a
 * suspension does (ADR 0097): a shop that may not open a session of its own
 * keeps nobody else's open either.
 */
export const endCrossingsInto = (
  organizationId: string,
  endedBy: CrossingEnding,
) =>
  Effect.gen(function* () {
    const store = yield* CrossingStoreTag;
    const ended = yield* store.endInto(organizationId, endedBy, new Date());
    const sessions = yield* SessionStoreTag;
    yield* Effect.forEach(
      ended,
      crossing =>
        crossing.sessionId === undefined
          ? Effect.void
          : sessions
              .revoke(crossing.sessionId)
              // Already gone: nothing to end.
              .pipe(Effect.catchTag('NotFound', () => Effect.void)),
      { discard: true, concurrency: 8 },
    );
    return ended.length;
  });

/** Close every crossing past its end, as ended by expiry; how many. */
export const expireCrossings = (now: Date) =>
  Effect.flatMap(CrossingStoreTag, store => store.expireDue(now));

/**
 * The permissions these verbs derive. Import them; never retype the verb — the
 * source scan in `@r10c/slices` checks each against the grant table.
 */
export const OPEN_CROSSING = permissionForUseCase(OpenCrossingUC);
export const ACT_CROSSING = permissionForUseCase(ActCrossingUC);
export const END_CROSSING = permissionForUseCase(EndCrossingUC);
export const READ_CROSSING = permissionForEntity(Crossing, 'read');

/**
 * Whether a session may still act for `organizationId` — what every refresh
 * asks again. A member's holds while the membership does; an operator's
 * crossing holds no membership, so it holds while the crossing is open,
 * unexpired and into a shop still open (ADR 0012).
 */
export const stillScoped = (record: SessionRecord, organizationId: string) => {
  const acting = actingOf(record.attributes);
  return acting === undefined
    ? Effect.flatMap(SessionScopeResolverTag, scopes =>
        scopes.isMember(String(record.userId), organizationId),
      )
    : Effect.flatMap(CrossingStoreTag, crossings =>
        crossings.isLive(acting.id, new Date()),
      );
};
