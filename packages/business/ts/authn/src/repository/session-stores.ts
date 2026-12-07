import { Context, type Effect } from 'effect';

/**
 * The provider's `id_token` for each r10c session, kept for RP-initiated
 * logout: ending a session at the provider needs the token it issued. `take`
 * reads and forgets in one step — a logout that runs twice must not replay it.
 */
export interface IdTokenStore {
  remember(sessionId: string, idToken: string): Effect.Effect<void>;
  take(sessionId: string): Effect.Effect<string | undefined>;
}

export class IdTokenStoreTag extends Context.Service<
  IdTokenStoreTag,
  IdTokenStore
>()('IdTokenStoreTag') {}

/**
 * The provider's session id (`sid`) to the r10c sessions it opened — the
 * index back-channel logout needs, because the provider names its own session
 * and never ours (ADR 0017). `take` empties the entry as it reads it.
 */
export interface ProviderSessionIndex {
  link(providerSessionId: string, sessionId: string): Effect.Effect<void>;
  take(providerSessionId: string): Effect.Effect<readonly string[]>;
}

export class ProviderSessionIndexTag extends Context.Service<
  ProviderSessionIndexTag,
  ProviderSessionIndex
>()('ProviderSessionIndexTag') {}

/**
 * How far the lifecycle reconciler has read the provider's user events
 * (ADR 0019). `read` answers where the next pass starts — never the future,
 * and with an overlap, because a missed deactivation is a session that
 * outlives its user.
 */
export interface LifecycleCursor {
  read: Effect.Effect<string>;
  write(at: string): Effect.Effect<void>;
}

export class LifecycleCursorTag extends Context.Service<
  LifecycleCursorTag,
  LifecycleCursor
>()('LifecycleCursorTag') {}

/**
 * What a session's token carries about who the user is acting as: the active
 * organization, the party role — **routing context, never a grant**
 * (ADR 0015) — and what that organization is entitled to (ADR 0037).
 *
 * `partyRole` is a plain string here: the closed set is
 * `party-management`'s, which this domain may not import, and the resolver
 * that reads the store narrows to it.
 */
export interface SessionScope {
  readonly organizationId?: string;
  readonly partyRole: string;
  readonly partyId?: string;
  readonly entitlements: readonly string[];
  /**
   * Every organization the person is a member of is suspended (ADR 0097): the
   * back office has nowhere to open them, so the sign-in is refused rather
   * than opened with no organization, which would read as a buyer's session.
   */
  readonly suspended?: true;
}

/**
 * The id a party created for a buyer on first sight is given: derived from
 * the user, so two sign-ins racing to create it name the same record and the
 * store's unique index decides, rather than leaving two parties for one person.
 */
export const buyerPartyIdOf = (userId: string): string => `party-${userId}`;

/** A buyer's scope: always a party, never an organization. */
export interface BuyerScope {
  readonly partyId: string;
  readonly partyRole: 'customer';
  readonly entitlements: readonly [];
}

/** One organization a party is a member of, as the switcher lists it. */
export interface MembershipChoice {
  readonly organizationId: string;
  /** The organization's display name; absent when its record is missing. */
  readonly name?: string;
  readonly isDefault: boolean;
}

export interface SessionScopeResolver {
  /** What a session opens as at sign-in: the default membership's scope. */
  readonly forUser: (userId: string) => Effect.Effect<SessionScope>;
  /**
   * What a session opens as in one named organization, or `undefined` when the
   * user holds no membership there. The membership is the authority: an
   * organization id in a request is never a scope by itself.
   */
  readonly forMembership: (
    userId: string,
    organizationId: string,
  ) => Effect.Effect<SessionScope | undefined>;
  /**
   * Whether the user still holds a membership in an open organization —
   * what a refresh asks of a session it re-signs (ADR 0097 §2), without
   * resolving the claims again.
   */
  readonly isMember: (
    userId: string,
    organizationId: string,
  ) => Effect.Effect<boolean>;
  /**
   * What a storefront session opens as (ADR 0093): the user's own party and a
   * platform-wide `customer` role, both written on first sight, and **no
   * organization** — a buyer session never carries a tenant scope, whatever
   * memberships the same person holds. `fullName` names a party created here.
   */
  readonly forBuyer: (
    userId: string,
    fullName: string,
  ) => Effect.Effect<BuyerScope>;
  /** Every organization the user is a member of, default first. */
  readonly membershipsOf: (
    userId: string,
  ) => Effect.Effect<readonly MembershipChoice[]>;
}

export class SessionScopeResolverTag extends Context.Service<
  SessionScopeResolverTag,
  SessionScopeResolver
>()('SessionScopeResolverTag') {}
