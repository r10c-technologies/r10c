import { OrganizationStatus } from '../entities/organization';

/** A lifecycle move, named as the verb that asks for it. */
export type OrganizationTransition = 'suspend' | 'reinstate';

/**
 * Every lifecycle move a shop can make (ADR 0097): the status it leaves and
 * the status it lands in. One table for the verbs' `availableWhen`, their
 * answers and the store's conditional write, so the three cannot disagree
 * about which status a suspension starts from.
 */
export const ORGANIZATION_TRANSITIONS = {
  suspend: {
    from: OrganizationStatus.Active,
    to: OrganizationStatus.Suspended,
  },
  reinstate: {
    from: OrganizationStatus.Suspended,
    to: OrganizationStatus.Active,
  },
} as const satisfies Record<
  OrganizationTransition,
  { readonly from: OrganizationStatus; readonly to: OrganizationStatus }
>;
