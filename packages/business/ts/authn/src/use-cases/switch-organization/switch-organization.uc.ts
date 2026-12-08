import { permissionForUseCase } from '@entifix/authz';
import { SessionStoreTag } from '@entifix/business';
import { type EntityId, useCase } from '@entifix/core';
import { Context, Effect, Schema } from 'effect';

import { UserIdentity } from '../../entities/user-identity';
import { LeaveCrossingFirst, NotAMember } from '../../errors';
import { SessionScopeResolverTag } from '../../repository';
import { actingOf } from '../../values';
import { remainingSecondsOf, reopenSession } from './reopen-session';

/** Whose session to move, and where. */
export interface SwitchOrganizationInput {
  readonly userId: EntityId;
  /** The session making the request: it is the one replaced. */
  readonly sessionId: string;
  readonly organizationId: string;
}

/** Input tag: the caller and the organization they picked, provided per call. */
export class SwitchOrganizationInputTag extends Context.Service<
  SwitchOrganizationInputTag,
  SwitchOrganizationInput
>()('SwitchOrganizationInputTag') {}

/** What a switch names: the organization to move to. */
export const SwitchOrganizationPayload = Schema.Struct({
  organizationId: Schema.String,
});

/**
 * Move the caller's session to another organization they are a member of.
 *
 * A session's scope is resolved once and carried, so `requirePrincipal` stays
 * stateless (ADR 0004); a switch is therefore a **new session** with the new
 * scope, and the old one revoked. Three things carry over, or the switch
 * would be a hole:
 * - **the ceiling.** The new session is opened with what was left of the old
 *   one's absolute lifetime, so switching back and forth never extends it;
 * - **the provider's logout.** The old session's `id_token` moves to the new
 *   one, and the provider's `sid` it names is linked to the new id, so
 *   back-channel logout still ends it (ADR 0017);
 * - **the device**, as a label — but no new-device notice, since nothing new
 *   signed in.
 *
 * The membership is the authority: an organization the caller is no member of
 * answers `NotAMember`, whatever the request named. An operator holds no
 * membership, so there is nothing for them to switch to — their cross-tenant
 * reach is ADR 0012's, not this.
 */
@useCase({
  entity: UserIdentity,
  key: 'switch-organization',
  binding: 'unbound',
  placement: 'context-independent',
  labelKey: 'entity:user-identity.useCases.switchOrganization',
  keywordsKey: 'entity:user-identity.useCases.switchOrganizationKeywords',
  payload: SwitchOrganizationPayload,
  errors: [NotAMember, LeaveCrossingFirst],
})
export class SwitchOrganizationUC {
  static run() {
    return Effect.gen(function* () {
      const { userId, sessionId, organizationId } =
        yield* SwitchOrganizationInputTag;
      const scopes = yield* SessionScopeResolverTag;
      const sessions = yield* SessionStoreTag;

      const current = yield* sessions.read(sessionId);
      if (actingOf(current.attributes) !== undefined) {
        return yield* new LeaveCrossingFirst();
      }
      const scope = yield* scopes.forMembership(String(userId), organizationId);
      if (scope === undefined) return yield* new NotAMember();

      return yield* reopenSession(
        current,
        {
          roles: current.roles,
          attributes: current.attributes,
          activeOrganizationId: scope.organizationId,
          partyRole: scope.partyRole,
          partyId: scope.partyId,
          entitlements: scope.entitlements,
        },
        remainingSecondsOf(current),
      );
    });
  }
}

/**
 * The permission this use case derives. Import it; never retype the verb — the
 * source scan in `@r10c/slices` checks this string against the grant table.
 */
export const SWITCH_ORGANIZATION = permissionForUseCase(SwitchOrganizationUC);
