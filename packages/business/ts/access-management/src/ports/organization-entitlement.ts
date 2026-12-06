import type { TechnicalFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

/**
 * The domains an organization is provisioned for, read from the store at the
 * moment of asking — the token carries them too, but only as they stood at
 * sign-in (ADR 0007), and a shop's Módulos screen must not show a module
 * added since as missing (ADR 0096).
 *
 * An organization with no entitlement row is provisioned for nothing: this is
 * a ceiling, so the direction to be wrong in is the narrow one.
 */
export class OrganizationEntitlementTag extends Context.Service<
  OrganizationEntitlementTag,
  {
    readonly domainsOf: (
      organizationId: string,
    ) => Effect.Effect<readonly string[], TechnicalFailure>;
  }
>()('@r10c/access-management/OrganizationEntitlement') {}
