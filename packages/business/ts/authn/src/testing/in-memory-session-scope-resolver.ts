import { isClosedOrganization } from '@r10c/business-ts-party-contracts';
import { Effect } from 'effect';

import {
  buyerPartyIdOf,
  type SessionScope,
  type SessionScopeResolver,
} from '../repository/session-stores';
import type { PartyWorld } from './session-scope-resolver.contract';

const PRECEDENCE = ['operator', 'vendor', 'customer'] as const;

/**
 * A {@link SessionScopeResolver} over a {@link PartyWorld} held in memory, for
 * the specs of whatever opens a session. It runs
 * `describeSessionScopeResolverContract`, so it picks the organization and the
 * role by the same rules as the Mongo resolver.
 */
export const makeInMemorySessionScopeResolver = (
  world: PartyWorld,
): SessionScopeResolver => {
  const roleOf = (partyId: string, organizationId: string | undefined) => {
    const held = (inOrganization: string | undefined) =>
      roles
        .filter(
          one =>
            one.partyId === partyId && one.organizationId === inOrganization,
        )
        .map(one => one.role);
    const inContext = organizationId === undefined ? [] : held(organizationId);
    const playing = inContext.length > 0 ? inContext : held(undefined);
    return PRECEDENCE.find(role => playing.includes(role)) ?? 'customer';
  };

  // Copies, because `forBuyer` writes: a world handed in stays as it was.
  const individuals = [...world.individuals];
  const roles = [...world.roles];
  const partyOf = (userId: string) =>
    individuals.find(one => one.userId === userId);
  const suspended = new Set(
    world.organizations
      .filter(one => isClosedOrganization(one.status))
      .map(one => one.id),
  );
  const heldBy = (partyId: string) =>
    world.memberships.filter(one => one.partyId === partyId);
  const membershipsOf = (partyId: string) =>
    [...heldBy(partyId).filter(one => !suspended.has(one.organizationId))].sort(
      (left, right) =>
        Number(right.isDefault === true) - Number(left.isDefault === true),
    );

  const scopeIn = (
    partyId: string,
    organizationId: string | undefined,
  ): SessionScope => {
    const partyRole = roleOf(partyId, organizationId);
    if (organizationId === undefined) {
      return { partyId, partyRole, entitlements: [] };
    }
    return {
      organizationId,
      partyId,
      partyRole,
      entitlements: [
        ...(world.entitlements.find(
          one => one.organizationId === organizationId,
        )?.domains ?? []),
      ],
    };
  };

  return {
    forUser: userId =>
      Effect.sync((): SessionScope => {
        const party = partyOf(userId);
        if (party === undefined) {
          return { partyRole: 'customer', entitlements: [] };
        }
        const live = membershipsOf(party.id)[0]?.organizationId;
        if (live === undefined && heldBy(party.id).length > 0) {
          return { ...scopeIn(party.id, undefined), suspended: true };
        }
        return scopeIn(party.id, live);
      }),
    forMembership: (userId, organizationId) =>
      Effect.sync(() => {
        const party = partyOf(userId);
        if (party === undefined) return undefined;
        return membershipsOf(party.id).some(
          one => one.organizationId === organizationId,
        )
          ? scopeIn(party.id, organizationId)
          : undefined;
      }),
    isMember: (userId, organizationId) =>
      Effect.sync(() => {
        const party = partyOf(userId);
        return (
          party !== undefined &&
          membershipsOf(party.id).some(
            one => one.organizationId === organizationId,
          )
        );
      }),
    forBuyer: userId =>
      Effect.sync(() => {
        const existing = partyOf(userId);
        const partyId = existing?.id ?? buyerPartyIdOf(userId);
        if (existing === undefined) individuals.push({ id: partyId, userId });
        if (
          !roles.some(
            one =>
              one.partyId === partyId &&
              one.role === 'customer' &&
              one.organizationId === undefined,
          )
        ) {
          roles.push({ partyId, role: 'customer' });
        }
        return { partyId, partyRole: 'customer' as const, entitlements: [] };
      }),
    membershipsOf: userId =>
      Effect.sync(() => {
        const party = partyOf(userId);
        if (party === undefined) return [];
        return membershipsOf(party.id).map(one => {
          const name = world.organizations.find(
            organization => organization.id === one.organizationId,
          )?.name;
          return {
            organizationId: one.organizationId,
            ...(name === undefined ? {} : { name }),
            isDefault: one.isDefault === true,
          };
        });
      }),
  };
};
