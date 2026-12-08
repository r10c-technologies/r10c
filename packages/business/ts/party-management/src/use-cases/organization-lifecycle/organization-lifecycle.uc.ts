import { permissionForUseCase } from '@entifix/authz';
import { SessionStoreTag } from '@entifix/business';
import {
  type EntifixFailure,
  NotFound,
  UnavailableInState,
  useCase,
} from '@entifix/core';
import { MODULES } from '@r10c/business-ts-authz-grants';
import { isEmailAddress } from '@r10c/utils-ts-type';
import { Effect, Schema } from 'effect';

import { Organization } from '../../entities/organization';
import {
  InvalidOnboarding,
  InviteeHoldsAnotherRole,
  OrganizationNotTransitionable,
  SlugTaken,
  UnknownModule,
} from '../../failures/organization-failures';
import {
  type MemberAdmission,
  type MemberUserIds,
  OrganizationLifecycleTag,
  type ShopMember,
} from '../../ports/organization-lifecycle';
import { ORGANIZATION_TRANSITIONS } from '../../values/organization-transitions';

/** Lowercase words joined by single hyphens, as a shop is spelled aloud. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 48;

/** What `onboard` accepts: the shop, its modules and the person who runs it. */
export const OnboardingPayload = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  domains: Schema.Array(Schema.String),
  adminEmail: Schema.String,
  adminDisplayName: Schema.String,
});
export type OnboardingPayload = typeof OnboardingPayload.Type;

/** What `set-entitlements` accepts: the modules the shop has from now on. */
export const EntitlementsPayload = Schema.Struct({
  domains: Schema.Array(Schema.String),
});
export type EntitlementsPayload = typeof EntitlementsPayload.Type;

/** What `suspend` accepts: why, in the operator's words. */
export const SuspensionPayload = Schema.Struct({
  reason: Schema.String,
});
export type SuspensionPayload = typeof SuspensionPayload.Type;

/** What `invite-admin` accepts: who to invite, or to invite again. */
export const AdminInvitationPayload = Schema.Struct({
  email: Schema.String,
  displayName: Schema.String,
});
export type AdminInvitationPayload = typeof AdminInvitationPayload.Type;

export const StaffInvitationPayload = Schema.Struct({
  email: Schema.String,
  displayName: Schema.String,
  roleIds: Schema.Array(Schema.String),
});
export type StaffInvitationPayload = typeof StaffInvitationPayload.Type;

/**
 * How the caller turns an address into an account it may make a shop's admin:
 * adopt the one that exists, or register one. The account is authn's, so the
 * composition supplies it; this domain only says when it runs — after every
 * check that needs no account, before the unit that needs one.
 */
export type AdmitMember<E, R> = (
  email: string,
  displayName: string,
) => Effect.Effect<ShopMember, E, R>;

const MODULE_ORDER = MODULES.map(module => module.domain);

/**
 * The modules asked for, in `MODULES` order and once each, or the first one
 * the platform does not offer. Empty is refused: a shop provisioned for
 * nothing can sign in to a back office with nothing in it.
 */
export const modulesOf = (
  domains: readonly string[],
): Effect.Effect<readonly string[], UnknownModule | InvalidOnboarding> =>
  Effect.gen(function* () {
    const unknown = domains.find(domain => !MODULE_ORDER.includes(domain));
    if (unknown !== undefined) {
      return yield* Effect.fail(new UnknownModule({ domain: unknown }));
    }
    const chosen = MODULE_ORDER.filter(domain => domains.includes(domain));
    if (chosen.length === 0) {
      return yield* Effect.fail(new InvalidOnboarding({ field: 'domains' }));
    }
    return chosen;
  });

/**
 * Who a use case admitted as a shop's admin, as admitted: the address and
 * name the provider's invitation goes to, cleaned once, here.
 */
export interface Invitee {
  readonly email: string;
  readonly displayName: string;
}

const checkedAddress = (email: string) =>
  isEmailAddress(email)
    ? Effect.succeed(email.trim().toLowerCase())
    : Effect.fail(new InvalidOnboarding({ field: 'adminEmail' }));

/**
 * End every session a member holds. A session carries its scope and its
 * entitlements from the moment it opened, and a refresh re-signs them as they
 * stood (ADR 0004): without this a suspended shop keeps working until each
 * session's ceiling, and a module removed stays on every open tab.
 */
const revokeMembers = (members: MemberUserIds) =>
  Effect.gen(function* () {
    const sessions = yield* SessionStoreTag;
    yield* Effect.forEach(
      members,
      userId =>
        sessions
          .revokeAllForUser(userId)
          // Nobody signed in: nothing to end.
          .pipe(Effect.catchTag('NotFound', () => Effect.void)),
      { discard: true, concurrency: 8 },
    );
  });

/**
 * An operator provisions a shop (ADR 0097): the organization, the modules it
 * has, and the person who runs it, invited to set their own credential.
 *
 * ⚠️ **Every check that needs no account runs first.** The slug and the
 * modules are refused before `admitAdmin` creates anybody, so a typo never
 * leaves an account behind. What can still fail after it — the slug taken in
 * between — leaves an account with no membership, which signs in to nothing,
 * and submitting the form again adopts it rather than registering a second.
 *
 * The organization starts with no fiscal identity, and so unannounced: the
 * storefront shows a shop only once its own admin has stated who issues its
 * documents (ADR 0078 §6).
 */
@useCase({
  entity: Organization,
  key: 'onboard',
  // `unbound`: the back office reaches it only through its own page (`form`),
  // as it reaches a customer import (ADR 0088 §8).
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.onboard',
  payload: OnboardingPayload,
  form: 'organization-onboarding',
  errors: [
    SlugTaken,
    InvalidOnboarding,
    UnknownModule,
    InviteeHoldsAnotherRole,
  ],
})
export class OnboardOrganizationUC {
  static run<E, R>(input: {
    readonly payload: OnboardingPayload;
    readonly admitAdmin: AdmitMember<E, R>;
    readonly newId?: () => string;
  }): Effect.Effect<
    {
      readonly organizationId: string;
      readonly adminUserId: string;
      readonly invitee: Invitee;
    },
    SlugTaken | InvalidOnboarding | UnknownModule | EntifixFailure | E,
    R | OrganizationLifecycleTag
  > {
    return Effect.gen(function* () {
      const { payload } = input;
      const name = payload.name.trim();
      if (name === '') {
        return yield* Effect.fail(new InvalidOnboarding({ field: 'name' }));
      }
      const slug = payload.slug.trim();
      if (!SLUG.test(slug) || slug.length > SLUG_MAX) {
        return yield* Effect.fail(new InvalidOnboarding({ field: 'slug' }));
      }
      const domains = yield* modulesOf(payload.domains);
      const email = yield* checkedAddress(payload.adminEmail);

      const lifecycle = yield* OrganizationLifecycleTag;
      if (!(yield* lifecycle.slugFree(slug))) {
        return yield* Effect.fail(new SlugTaken({ slug }));
      }

      const invitee = { email, displayName: payload.adminDisplayName.trim() };
      const admin = yield* input.admitAdmin(invitee.email, invitee.displayName);
      const organizationId = (input.newId ?? (() => crypto.randomUUID()))();
      yield* lifecycle.onboard({ organizationId, name, slug, domains, admin });
      return { organizationId, adminUserId: admin.userId, invitee };
    });
  }
}

/**
 * Change the modules a shop has (ADR 0097). Re-announces it, so the published
 * vendor's `holdsStock` and `acceptsCod` follow at once, and ends every
 * member's session, so the next one carries the new ceiling (ADR 0037).
 */
@useCase({
  entity: Organization,
  key: 'set-entitlements',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.setEntitlements',
  payload: EntitlementsPayload,
  availableWhen: { member: 'status', in: ['active'] },
  form: 'organization-entitlements',
  errors: [
    NotFound,
    UnknownModule,
    InvalidOnboarding,
    OrganizationNotTransitionable,
    UnavailableInState,
  ],
})
export class SetEntitlementsUC {
  static run(input: {
    readonly organizationId: string;
    readonly payload: EntitlementsPayload;
  }) {
    return Effect.gen(function* () {
      const domains = yield* modulesOf(input.payload.domains);
      const lifecycle = yield* OrganizationLifecycleTag;
      const members = yield* lifecycle.setDomains(
        input.organizationId,
        domains,
      );
      yield* revokeMembers(members);
      return { domains };
    });
  }
}

/**
 * Suspend a shop (ADR 0097): its members can no longer open a session in it,
 * their open ones end now, the storefront stops showing what it sells and a
 * checkout naming it is refused. Nothing is deleted — suspension is a billing
 * or compliance state, and `reinstate` undoes it.
 */
@useCase({
  entity: Organization,
  key: 'suspend',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.suspend',
  payload: SuspensionPayload,
  availableWhen: {
    member: 'status',
    in: [ORGANIZATION_TRANSITIONS.suspend.from],
  },
  form: 'organization-suspension',
  errors: [
    NotFound,
    InvalidOnboarding,
    OrganizationNotTransitionable,
    UnavailableInState,
  ],
})
export class SuspendOrganizationUC {
  static run(input: {
    readonly organizationId: string;
    readonly payload: SuspensionPayload;
  }) {
    return Effect.gen(function* () {
      const reason = input.payload.reason.trim();
      if (reason === '') {
        return yield* Effect.fail(new InvalidOnboarding({ field: 'reason' }));
      }
      const lifecycle = yield* OrganizationLifecycleTag;
      const members = yield* lifecycle.transition(
        input.organizationId,
        'suspend',
        reason,
      );
      yield* revokeMembers(members);
      return { status: ORGANIZATION_TRANSITIONS.suspend.to };
    });
  }
}

/**
 * Reinstate a suspended shop (ADR 0097): its members may sign in again and the
 * storefront shows it again. Sessions are ended here too, though none can be
 * open in it: a member signed in to another shop keeps a switcher that left
 * this one out.
 */
@useCase({
  entity: Organization,
  key: 'reinstate',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.reinstate',
  availableWhen: {
    member: 'status',
    in: [ORGANIZATION_TRANSITIONS.reinstate.from],
  },
  confirm: {
    tone: 'neutral',
    messageKey: 'entity:organization.useCases.reinstateConfirm',
  },
  errors: [NotFound, OrganizationNotTransitionable, UnavailableInState],
})
export class ReinstateOrganizationUC {
  static run(input: { readonly organizationId: string }) {
    return Effect.gen(function* () {
      const lifecycle = yield* OrganizationLifecycleTag;
      const members = yield* lifecycle.transition(
        input.organizationId,
        'reinstate',
        '',
      );
      yield* revokeMembers(members);
      return { status: ORGANIZATION_TRANSITIONS.reinstate.to };
    });
  }
}

/**
 * Admit a person into an active organization under one invitation: the
 * standing is read before `admit` registers anybody and checked again by the
 * write, so inviting into a suspended shop leaves no account behind.
 */
const admitInto = <E, R>(
  organizationId: string,
  payload: { readonly email: string; readonly displayName: string },
  admit: AdmitMember<E, R>,
  admission: MemberAdmission,
) =>
  Effect.gen(function* () {
    const email = yield* checkedAddress(payload.email);
    const lifecycle = yield* OrganizationLifecycleTag;
    const standing = yield* lifecycle.standing(organizationId);
    if (standing !== 'active') {
      return yield* Effect.fail(
        new OrganizationNotTransitionable({
          organizationId,
          standing,
          transition: admission,
        }),
      );
    }
    const invitee = { email, displayName: payload.displayName.trim() };
    const member = yield* admit(invitee.email, invitee.displayName);
    const added = yield* lifecycle.addMember(organizationId, member, admission);
    return { userId: member.userId, ...added, invitee };
  });

/**
 * Invite a shop's admin (ADR 0097): a second admin, or the first one again
 * when their invitation was lost or the provider step of `onboard` failed.
 * A person already a member is invited again and not made a member twice.
 *
 * The organization's status is read before `admitAdmin` and checked again by
 * the write, so inviting into a suspended shop registers nobody.
 */
@useCase({
  entity: Organization,
  key: 'invite-admin',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.inviteAdmin',
  payload: AdminInvitationPayload,
  availableWhen: { member: 'status', in: ['active'] },
  form: 'organization-admin-invitation',
  errors: [
    NotFound,
    InvalidOnboarding,
    InviteeHoldsAnotherRole,
    OrganizationNotTransitionable,
    UnavailableInState,
  ],
})
export class InviteAdminUC {
  static run<E, R>(input: {
    readonly organizationId: string;
    readonly payload: AdminInvitationPayload;
    readonly admitAdmin: AdmitMember<E, R>;
  }): Effect.Effect<
    {
      readonly adminUserId: string;
      readonly membership: 'added' | 'already-member';
      readonly invitee: Invitee;
    },
    | NotFound
    | InvalidOnboarding
    | OrganizationNotTransitionable
    | EntifixFailure
    | E,
    R | OrganizationLifecycleTag
  > {
    return Effect.map(
      admitInto(
        input.organizationId,
        input.payload,
        input.admitAdmin,
        'invite-admin',
      ),
      ({ userId, membership, invitee }) => ({
        adminUserId: userId,
        membership,
        invitee,
      }),
    );
  }
}

/**
 * A shop's admin invites a member of its staff (ADR 0098): an account on the
 * `staff` rung, which grants nothing of the shop's work by itself, and a
 * membership whose roles the shop assigns. Into the admin's own shop only — an
 * organization other than the active one is missing, never forbidden, so the
 * verb is no oracle for which shops exist.
 */
@useCase({
  entity: Organization,
  key: 'invite-staff',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:organization.useCases.inviteStaff',
  payload: StaffInvitationPayload,
  availableWhen: { member: 'status', in: ['active'] },
  form: 'organization-staff-invitation',
  errors: [
    NotFound,
    InvalidOnboarding,
    InviteeHoldsAnotherRole,
    OrganizationNotTransitionable,
    UnavailableInState,
  ],
})
export class InviteStaffUC {
  static run<E, R>(input: {
    readonly organizationId: string;
    readonly activeOrganizationId: string | undefined;
    readonly payload: StaffInvitationPayload;
    readonly admitStaff: AdmitMember<E, R>;
  }): Effect.Effect<
    {
      readonly staffUserId: string;
      readonly membership: 'added' | 'already-member';
      readonly membershipId: string;
      readonly invitee: Invitee;
    },
    | NotFound
    | InvalidOnboarding
    | OrganizationNotTransitionable
    | EntifixFailure
    | E,
    R | OrganizationLifecycleTag
  > {
    if (input.activeOrganizationId !== input.organizationId) {
      return Effect.fail(new NotFound({ entity: 'organization' }));
    }
    return Effect.map(
      admitInto(
        input.organizationId,
        input.payload,
        input.admitStaff,
        'invite-staff',
      ),
      ({ userId, ...added }) => ({ staffUserId: userId, ...added }),
    );
  }
}

/**
 * The permissions these use cases derive. Import them; never retype a verb —
 * the source scan checks each against the grant table.
 */
export const ONBOARD_ORGANIZATION = permissionForUseCase(OnboardOrganizationUC);
export const SET_ENTITLEMENTS = permissionForUseCase(SetEntitlementsUC);
export const SUSPEND_ORGANIZATION = permissionForUseCase(SuspendOrganizationUC);
export const REINSTATE_ORGANIZATION = permissionForUseCase(
  ReinstateOrganizationUC,
);
export const INVITE_ADMIN = permissionForUseCase(InviteAdminUC);
export const INVITE_STAFF = permissionForUseCase(InviteStaffUC);
