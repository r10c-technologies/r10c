import type { Capability } from '../types.js';

/**
 * Identity and sessions. The three self-service verbs are done from the account
 * pages, which `ACCOUNT_DESTINATIONS` serves without a workspace address, so
 * they name no screen; the two administrative ones live on the users master.
 */
export const authnCapabilities: readonly Capability[] = [
  {
    id: 'authn:user-identity:revoke-sessions',
    oda: 'TMFC020',
    entities: ['authn:user-identity', 'authn:user-device'],
    permissions: ['authn:user-identity:revoke-sessions'],
    screens: ['master:user-identity'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:user-identity:update-aspects',
    oda: 'TMFC020',
    entities: ['authn:user-identity'],
    permissions: ['authn:user-identity:update-aspects'],
    screens: ['master:user-identity'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:user-identity:sign-out-others',
    oda: 'TMFC020',
    entities: ['authn:user-identity', 'authn:user-device'],
    permissions: ['authn:user-identity:sign-out-others'],
    screens: ['page:/account/sessions'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:user-identity:switch-organization',
    oda: 'TMFC020',
    entities: ['authn:user-identity'],
    permissions: ['authn:user-identity:switch-organization'],
    screens: [],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:user-device:sign-out-session',
    oda: 'TMFC020',
    entities: ['authn:user-device'],
    permissions: ['authn:user-device:sign-out-session'],
    screens: ['page:/account/sessions'],
    status: 'implemented',
    verticals: 'all',
  },
  // An operator's crossing into one shop (ADR 0012): opened from the shop's
  // record, ended from the banner every page shows while it lasts.
  {
    id: 'authn:crossing:open',
    oda: 'TMFC020',
    entities: ['authn:crossing', 'party-management:organization'],
    permissions: ['authn:crossing:open'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:crossing:act',
    oda: 'TMFC020',
    entities: ['authn:crossing', 'party-management:organization'],
    permissions: ['authn:crossing:act'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  // The shop's own log of who from the platform went in, why and for how
  // long — narrowed to the shop's admin's own organization.
  {
    id: 'authn:crossing:read',
    oda: 'TMFC020',
    entities: ['authn:crossing'],
    permissions: ['authn:crossing:read'],
    screens: ['operation:crossing'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'authn:crossing:end',
    oda: 'TMFC020',
    entities: ['authn:crossing'],
    permissions: ['authn:crossing:end'],
    screens: [],
    status: 'implemented',
    verticals: 'all',
  },
];
