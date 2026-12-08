import type { Capability } from '../types.js';

/**
 * The organization as a party. Its fiscal identity and whether it takes
 * payment links are stated by its own
 * `admin` from the back office's organization page, which — like the account
 * pages — is the caller's own record rather than a master, so it names no
 * workspace screen.
 */
export const partyManagementCapabilities: readonly Capability[] = [
  {
    id: 'party-management:organization:set-fiscal-identity',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:set-fiscal-identity'],
    screens: ['page:/account/organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:set-payment-link-acceptance',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:set-payment-link-acceptance'],
    screens: ['page:/account/organization'],
    status: 'implemented',
    verticals: 'all',
  },
  // #671: the number a receipt's WhatsApp link writes to.
  {
    id: 'party-management:organization:set-whatsapp-number',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:set-whatsapp-number'],
    screens: ['page:/account/organization'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0097: the operator opens a shop and runs its lifecycle from the
  // Organizaciones master.
  {
    id: 'party-management:organization:onboard',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:onboard'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:set-entitlements',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:set-entitlements'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:suspend',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:suspend'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:reinstate',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:reinstate'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:invite-admin',
    oda: 'TMFC028',
    entities: ['party-management:organization'],
    permissions: ['party-management:organization:invite-admin'],
    screens: ['master:organization'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'party-management:organization:invite-staff',
    oda: 'TMFC028',
    entities: ['party-management:organization', 'access-management:membership'],
    permissions: ['party-management:organization:invite-staff'],
    screens: ['master:membership'],
    status: 'implemented',
    verticals: 'all',
  },
];
