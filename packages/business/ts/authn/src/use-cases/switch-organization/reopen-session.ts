import {
  type SessionData,
  type SessionRecord,
  SessionStoreTag,
} from '@entifix/business';
import { Effect } from 'effect';

import { IdTokenStoreTag, ProviderSessionIndexTag } from '../../repository';
import { SESSION_IDLE_TTL_SECONDS } from '../../values';

/**
 * The provider's session id an `id_token` names, read from its payload. The
 * token was verified when it was stored, at sign-in; this reads it back, it
 * does not trust it anew.
 */
export const providerSessionOf = (idToken: string): string | undefined => {
  try {
    const segment = (idToken.split('.')[1] ?? '')
      .replaceAll('-', '+')
      .replaceAll('_', '/');
    const payload = JSON.parse(atob(segment)) as { sid?: unknown };
    return typeof payload.sid === 'string' ? payload.sid : undefined;
  } catch {
    return undefined;
  }
};

/** Whole seconds from now until the ISO instant `at`, never under `floor`. */
export const secondsUntil = (at: string, floor: number): number =>
  Math.max(floor, Math.floor((Date.parse(at) - Date.now()) / 1000));

/** Seconds left before `record` reaches its absolute ceiling, at least one. */
export const remainingSecondsOf = (record: SessionRecord): number =>
  secondsUntil(record.absoluteExpiresAt, 1);

/**
 * Replace a session with a new one carrying another scope — a switch, a
 * crossing opened or a crossing ended. A session's scope is resolved once and
 * carried (ADR 0004), so a new scope is a **new session** and the old one
 * revoked; two things carry over, or the move would be a hole:
 * - **the provider's logout.** The old session's `id_token` moves to the new
 *   one, and the provider's `sid` it names is linked to the new id, so
 *   back-channel logout still ends it (ADR 0017);
 * - **the device**, as a label, with no new-device notice: nothing new signed
 *   in.
 *
 * `absoluteTtlSeconds` is the caller's: never more than what the old session
 * had left, so moving never extends a session's ceiling.
 */
export const reopenSession = (
  current: SessionRecord,
  data: Omit<SessionData, 'userId' | 'subject' | 'device'>,
  absoluteTtlSeconds: number,
) =>
  Effect.gen(function* () {
    const sessions = yield* SessionStoreTag;
    const next = yield* sessions.create(
      {
        ...data,
        userId: current.userId,
        subject: current.subject,
        device: current.device,
      },
      {
        idleTtlSeconds: Math.min(SESSION_IDLE_TTL_SECONDS, absoluteTtlSeconds),
        absoluteTtlSeconds,
      },
    );

    const idTokens = yield* IdTokenStoreTag;
    const idToken = yield* idTokens.take(current.sessionId);
    if (idToken !== undefined) {
      yield* idTokens.remember(next, idToken);
      const providerSessionId = providerSessionOf(idToken);
      if (providerSessionId !== undefined) {
        const providerSessions = yield* ProviderSessionIndexTag;
        yield* providerSessions.link(providerSessionId, next);
      }
    }

    yield* sessions.revoke(current.sessionId);
    return yield* sessions.read(next);
  });
