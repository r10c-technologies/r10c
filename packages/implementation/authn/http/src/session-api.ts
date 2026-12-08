import {
  RequestPrincipalTag,
  type SessionRecord,
  SessionStoreTag,
} from '@entifix/business';
import {
  defineEndpoint,
  DuplicateKey,
  implement,
  JsonBody,
  NotFound,
  serializeEntityCollection,
  StaleRevision,
} from '@entifix/core';
import {
  AccountRepositoryTag,
  DevMailboxTag,
  SessionScopeResolverTag,
  UserDevice,
  UserDeviceRepositoryTag,
} from '@r10c/business-ts-authn';
import { Context, Effect, Schema } from 'effect';

/**
 * Whether the development surface is served at all — `false` in production,
 * where its endpoint answers 404 so it does not even admit to existing. The
 * host decides, because whether this is production is a deployment fact.
 */
export class DevSurfaceEnabledTag extends Context.Service<
  DevSurfaceEnabledTag,
  boolean
>()('DevSurfaceEnabledTag') {}

/** What a session row looks like on the wire. */
const serializeSession = (record: SessionRecord, currentSessionId: string) => ({
  sessionId: record.sessionId,
  createdAt: record.createdAt,
  expiresAt: record.expiresAt,
  absoluteExpiresAt: record.absoluteExpiresAt,
  /** So the UI can label the row you are reading it from. */
  current: record.sessionId === currentSessionId,
  device: record.device ?? null,
});

/** A user's live sessions, newest first. */
export const listSessions = (userId: string, currentSessionId: string) =>
  Effect.gen(function* () {
    const sessions = yield* SessionStoreTag;
    const records = yield* sessions.listForUser(userId);
    return [...records]
      .sort(
        (left, right) =>
          Date.parse(right.createdAt) - Date.parse(left.createdAt),
      )
      .map(record => serializeSession(record, currentSessionId));
  });

const Items = Schema.Struct({ items: JsonBody });

/** `GET /api/auth/sessions` — where the caller is signed in. */
const mySessions = defineEndpoint({
  name: 'my-sessions',
  method: 'GET',
  path: '/api/auth/sessions',
  success: Items,
  errors: [DuplicateKey, StaleRevision, NotFound],
  guard: { kind: 'session' },
});

/**
 * `GET /api/auth/memberships` — the organizations the caller may switch to,
 * default first. Read from the caller's own party, never from an id in the
 * request.
 */
const myMemberships = defineEndpoint({
  name: 'my-memberships',
  method: 'GET',
  path: '/api/auth/memberships',
  success: Items,
  errors: [],
  guard: { kind: 'session' },
});

/** `GET /api/auth/devices` — the caller's remembered browsers. */
const myDevices = defineEndpoint({
  name: 'my-devices',
  method: 'GET',
  path: '/api/auth/devices',
  success: Items,
  errors: [],
  guard: { kind: 'session' },
});

/** Who the caller is, in words: what their account page shows. */
const Profile = Schema.Struct({
  displayName: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  organizationName: Schema.optionalKey(Schema.String),
});

/**
 * `GET /api/auth/profile` — the caller's own name, contact address and the
 * shop the session acts for. The token carries ids only, and an account page
 * that printed them showed a merchant `user-2` and their session's id (MVP
 * pre-flight, #697). Resolved from the verified token, never from a URL.
 */
const myProfile = defineEndpoint({
  name: 'my-profile',
  method: 'GET',
  path: '/api/auth/profile',
  success: Profile,
  errors: [],
  guard: { kind: 'session' },
});

/**
 * `GET /api/dev/outbox` — the notifications this service has sent. A link
 * sent by mail is never returned in a response body, so without a readable
 * record such a journey could not be tested end to end. Behind a session, and
 * served only while the development surface is enabled.
 */
const devOutbox = defineEndpoint({
  name: 'dev-outbox',
  method: 'GET',
  path: '/api/dev/outbox',
  query: { to: Schema.optionalKey(Schema.String) },
  success: Items,
  errors: [NotFound],
  guard: { kind: 'session' },
});

/**
 * A signed-in user's own sessions and devices, each resolving the caller from
 * the verified token — an id in the URL is never authority. No password
 * endpoints: changing a password, a second factor and account recovery are
 * the provider's self-service.
 */
export const sessionEndpoints = [
  implement(mySessions, () =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      return {
        items: yield* listSessions(
          String(principal.userId),
          principal.sessionId,
        ),
      };
    }),
  ),
  implement(myMemberships, () =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      const scopes = yield* SessionScopeResolverTag;
      const memberships = yield* scopes.membershipsOf(String(principal.userId));
      // Which one this session acts for, so the switcher can mark it without
      // a second read of the token.
      return {
        items: memberships.map(membership => ({
          ...membership,
          current: membership.organizationId === principal.organizationId,
        })),
      };
    }),
  ),
  implement(myProfile, () =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      const accounts = yield* AccountRepositoryTag;
      const scopes = yield* SessionScopeResolverTag;
      const [user, email, memberships] = yield* Effect.all(
        [
          accounts.findById(principal.userId),
          accounts.findContactAddress(principal.userId),
          scopes.membershipsOf(String(principal.userId)),
        ],
        { concurrency: 'unbounded' },
      );
      const organizationName = memberships.find(
        membership => membership.organizationId === principal.organizationId,
      )?.name;
      return {
        ...(user?.displayName === undefined
          ? {}
          : { displayName: user.displayName }),
        ...(email === null ? {} : { email }),
        ...(organizationName === undefined ? {} : { organizationName }),
      };
    }),
  ),
  implement(myDevices, () =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      const devices = yield* UserDeviceRepositoryTag;
      const items = yield* devices.listForUser(principal.userId);
      return { items: serializeEntityCollection(UserDevice, items) };
    }),
  ),
  implement(devOutbox, ({ query }) =>
    Effect.gen(function* () {
      if (!(yield* DevSurfaceEnabledTag)) {
        return yield* new NotFound({});
      }
      const mailbox = yield* DevMailboxTag;
      return { items: yield* mailbox.read(query.to) };
    }),
  ),
] as const;
