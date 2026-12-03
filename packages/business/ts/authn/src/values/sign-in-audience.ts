/**
 * Which surface a sign-in is for (ADR 0093).
 *
 * - `office` — the back office: the session opens in the user's default
 *   membership, as the role played there.
 * - `shop` — the storefront: the session opens as a **buyer**, with the user's
 *   own party and no organization, whatever memberships they hold.
 *
 * The set is closed because each value names a registered redirect URI at the
 * identity provider and a scope rule here; a value from a request that is not
 * one of them is refused, never mapped to a default.
 */
export const SignInAudiences = ['office', 'shop'] as const;

export type SignInAudience = (typeof SignInAudiences)[number];

export const isSignInAudience = (value: unknown): value is SignInAudience =>
  typeof value === 'string' &&
  (SignInAudiences as readonly string[]).includes(value);
