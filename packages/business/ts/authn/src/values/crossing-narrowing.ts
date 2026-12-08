import {
  type ResolutionRule,
  type VerifiedContext,
  When,
} from '@entifix/business';
import type { FilterGroup } from '@entifix/core';

import type { Crossing } from '../entities/crossing/crossing.entity';

/** Which crossings a caller may read: all, none, or one shop's. */
export type CrossingNarrowing = 'unscoped' | 'nothing' | FilterGroup<Crossing>;

/**
 * Who reads which crossings (ADR 0012, ADR 0053):
 * - the operator in their own scope reads every crossing ever opened;
 * - anybody acting for a shop — its admin, or an operator inside a crossing —
 *   reads that shop's, which is the shop's own access log;
 * - anybody else an empty page, never a `403` that would say one exists.
 */
export const crossingNarrowing = (): readonly ResolutionRule<
  (context: VerifiedContext) => CrossingNarrowing
>[] => [
  When(
    context =>
      context.partyRole === 'operator' && context.organizationId === undefined,
  ).use({ name: 'operator', impl: () => 'unscoped' }),
  When(context => context.organizationId !== undefined).use({
    name: 'shop',
    impl: ({ organizationId }): CrossingNarrowing => ({
      operator: 'and',
      values: [
        {
          property: 'organizationId',
          operator: 'eq',
          value: String(organizationId),
        },
      ],
    }),
  }),
];
