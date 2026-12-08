import {
  type ResolutionRule,
  type VerifiedContext,
  When,
} from '@entifix/business';
import type { Entity, FilterGroup } from '@entifix/core';

/** Which records a caller may read: all, none, or one shop's. */
export type ShopScopedNarrowing<T extends Entity> =
  'unscoped' | 'nothing' | FilterGroup<T>;

/**
 * The one rule for a record a shop owns and the operator oversees:
 * - the operator in their own scope, outside any shop, reads every shop's
 *   (ADR 0012);
 * - anybody acting for a shop — its staff, or an operator inside a crossing —
 *   reads that shop's, by the verified active organization and never anything
 *   the request names;
 * - anybody else an empty page, never a `403` that would say one exists.
 *
 * `property` is the member that names the owning shop: `organizationId` on a
 * crossing, a role or a membership (ADR 0098), `vendorId` on a hold (ADR 0099).
 */
export const shopScopedNarrowing = <T extends Entity>(
  property: keyof T & string,
): readonly ResolutionRule<
  (context: VerifiedContext) => ShopScopedNarrowing<T>
>[] => [
  When(
    context =>
      context.partyRole === 'operator' && context.organizationId === undefined,
  ).use({ name: 'operator', impl: () => 'unscoped' }),
  When(context => context.organizationId !== undefined).use({
    name: 'shop',
    impl: ({ organizationId }): ShopScopedNarrowing<T> =>
      ({
        operator: 'and',
        values: [{ property, operator: 'eq', value: String(organizationId) }],
      }) as FilterGroup<T>,
  }),
];
