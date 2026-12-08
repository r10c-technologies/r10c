import {
  type SessionRecord,
  type TokenClaims,
  TokenServiceTag,
} from '@entifix/business';
import {
  AccessTokenLifetimeTag,
  actingOf,
  secondsUntil,
  toPrincipal,
} from '@r10c/business-ts-authn';
import { Effect } from 'effect';

/**
 * The claims a session record's token is signed with — every re-sign of a
 * stored session (a refresh, a switch, a crossing opened or ended) builds
 * them here, so none of them can drop the acting mark (entifix ADR 0039) and
 * hand an operator inside a crossing an ordinary token.
 */
export const claimsOf = (record: SessionRecord): TokenClaims => {
  const acting = actingOf(record.attributes);
  return {
    userId: record.userId,
    subject: record.subject,
    sessionId: record.sessionId,
    roles: record.roles,
    activeOrganizationId: record.activeOrganizationId,
    partyRole: record.partyRole,
    partyId: record.partyId,
    entitlements: record.entitlements,
    ...(acting === undefined ? {} : { acting }),
  };
};

/**
 * A new session's answer, in the sign-in's own shape — a token and the
 * session it is for — so the Next app sets the cookies from a switch or a
 * crossing exactly as it does after a callback.
 */
export const sessionAnswer = (record: SessionRecord) =>
  Effect.gen(function* () {
    const tokens = yield* TokenServiceTag;
    const lifetime = yield* AccessTokenLifetimeTag;
    const accessToken = yield* tokens
      .sign(claimsOf(record), lifetime.seconds)
      .pipe(Effect.orDie);
    return {
      accessToken,
      sessionId: record.sessionId,
      expiresIn: lifetime.seconds,
      sessionExpiresIn: secondsUntil(record.absoluteExpiresAt, 0),
      principal: toPrincipal(record),
    };
  });
