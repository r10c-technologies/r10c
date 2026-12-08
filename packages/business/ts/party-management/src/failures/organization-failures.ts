import { Failure } from '@entifix/core';
import { Schema } from 'effect';

/**
 * A fiscal identity that would put a wrong name on every document issued for
 * this organization: a NIT whose check character does not match, an unknown
 * regime, a blank legal name or an establishment that is not a number.
 * `field` names the member, so a form can mark it.
 */
export class InvalidFiscalIdentity extends Failure.invalid<InvalidFiscalIdentity>()(
  'InvalidFiscalIdentity',
  'invalidFiscalIdentity',
  {
    field: Schema.Literals([
      'taxId',
      'legalName',
      'taxRegime',
      'establishmentCode',
    ]),
  },
  { message: ({ field }) => `the fiscal identity's ${field} is not valid` },
) {}

/**
 * A slug another organization already carries. The slug is what an operator
 * and a shop say to each other on the phone, so two shops never share one
 * (ADR 0097). A conflict with what is stored, enforced by a unique index.
 */
export class SlugTaken extends Failure.conflict<SlugTaken>()(
  'SlugTaken',
  'slugTaken',
  { slug: Schema.String },
  { message: ({ slug }) => `another organization is already "${slug}"` },
) {}

/**
 * A lifecycle form that cannot be submitted: a blank name, a slug that is not
 * lowercase words joined by hyphens, no module, an address that is not one, a
 * suspension with no reason. `field` names the member.
 */
export class InvalidOnboarding extends Failure.invalid<InvalidOnboarding>()(
  'InvalidOnboarding',
  'invalidOnboarding',
  {
    field: Schema.Literals(['name', 'slug', 'domains', 'adminEmail', 'reason']),
  },
  { message: ({ field }) => `the onboarding's ${field} is not valid` },
) {}

/**
 * A module the platform does not offer. `MODULES` is the one list a shop can
 * be provisioned from (ADR 0096), so any other domain is refused rather than
 * stored as a ceiling nothing reads.
 */
export class UnknownModule extends Failure.invalid<UnknownModule>()(
  'UnknownModule',
  'unknownModule',
  { domain: Schema.String },
  { message: ({ domain }) => `"${domain}" is not a module a shop can have` },
) {}

/**
 * A lifecycle move the organization's status does not allow: suspending a shop
 * already suspended, reinstating an active one, provisioning or inviting into
 * a suspended one. Checked by the write itself, so two operators racing leave
 * one winner.
 */
export class OrganizationNotTransitionable extends Failure.conflict<OrganizationNotTransitionable>()(
  'OrganizationNotTransitionable',
  'organizationNotTransitionable',
  {
    organizationId: Schema.String,
    standing: Schema.String,
    transition: Schema.String,
  },
  {
    message: ({ standing, transition }) =>
      `an organization that is ${standing} cannot ${transition}`,
  },
) {}

/**
 * An invitee whose account already exists at a rank other than `admin`. The
 * rank is global (ADR 0007), so raising a buyer or an operator to run a shop
 * is a decision about the person, never a side effect of inviting them.
 */
export class InviteeHoldsAnotherRole extends Failure.conflict<InviteeHoldsAnotherRole>()(
  'InviteeHoldsAnotherRole',
  'inviteeHoldsAnotherRole',
  { role: Schema.String, wanted: Schema.String },
  {
    message: ({ role, wanted }) =>
      `this address already belongs to an account that is ${role}, not ${wanted}`,
  },
) {}
