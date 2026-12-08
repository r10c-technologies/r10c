import type { EntifixFailure, NotFound, TechnicalFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { OrganizationStatus } from '../entities/organization';
import type {
  OrganizationNotTransitionable,
  SlugTaken,
} from '../failures/organization-failures';
import type { OrganizationTransition } from '../values/organization-transitions';

/** The person a shop is run by, once their account exists (ADR 0097). */
export interface ShopMember {
  readonly userId: string;
  readonly fullName: string;
}

/** Everything one onboarding writes, decided before the store is touched. */
export interface Onboarding {
  readonly organizationId: string;
  readonly name: string;
  readonly slug: string;
  /** Module domains, in `MODULES` order, never empty. */
  readonly domains: readonly string[];
  readonly admin: ShopMember;
}

/**
 * The user ids of everyone holding a membership in an organization: whose
 * sessions a lifecycle change revokes, because a session carries its scope
 * and its entitlements from the moment it opened (ADR 0004, ADR 0037).
 */
export type MemberUserIds = readonly string[];

/** Which invitation admits a member, named on a refusal of the organization's standing. */
export type MemberAdmission = 'invite-admin' | 'invite-staff';

export interface MemberAdded {
  readonly membership: 'added' | 'already-member';
  readonly membershipId: string;
}

/**
 * Where an organization is provisioned and moved through its life — the
 * operator's side of the record, beside the members the organization states
 * about itself.
 *
 * ⚠️ **One unit per call, announcement included.** Every write here changes
 * what the published vendor says (its name, its commerce facts, whether it is
 * suspended), so the store writes the organization and its announcement
 * together, exactly as the organization's own verbs do (ADR 0061).
 *
 * ⚠️ **Status is checked by the write, never read first and written after.**
 * A move whose organization is not in the status it leaves answers
 * {@link OrganizationNotTransitionable}, so two operators racing leave one
 * winner.
 */
export class OrganizationLifecycleTag extends Context.Service<
  OrganizationLifecycleTag,
  {
    /** Whether no organization carries `slug` yet. A hint: the write decides. */
    readonly slugFree: (
      slug: string,
    ) => Effect.Effect<boolean, TechnicalFailure>;
    /** The organization's status now, or `NotFound`. */
    readonly standing: (
      organizationId: string,
    ) => Effect.Effect<OrganizationStatus, NotFound | TechnicalFailure>;
    /**
     * The organization, its entitlement and its first admin's party, role and
     * membership — one unit. A slug another organization took meanwhile
     * answers {@link SlugTaken}.
     */
    readonly onboard: (
      onboarding: Onboarding,
    ) => Effect.Effect<void, SlugTaken | EntifixFailure>;
    /** Replace the modules of an active organization. */
    readonly setDomains: (
      organizationId: string,
      domains: readonly string[],
    ) => Effect.Effect<
      MemberUserIds,
      NotFound | OrganizationNotTransitionable | EntifixFailure
    >;
    /** Suspend an active organization, or reinstate a suspended one. */
    readonly transition: (
      organizationId: string,
      transition: OrganizationTransition,
      reason: string,
    ) => Effect.Effect<
      MemberUserIds,
      NotFound | OrganizationNotTransitionable | EntifixFailure
    >;
    /**
     * Make `member` a member of an active organization — its admin or its
     * staff (ADR 0098). Someone who already is answers `already-member`, so an
     * invitation re-sent is not a second membership; either way the answer
     * names the membership, for the roles a staff invitation assigns next.
     */
    readonly addMember: (
      organizationId: string,
      member: ShopMember,
      admission: MemberAdmission,
    ) => Effect.Effect<
      MemberAdded,
      NotFound | OrganizationNotTransitionable | EntifixFailure
    >;
  }
>()('@r10c/party-management/OrganizationLifecycle') {}
