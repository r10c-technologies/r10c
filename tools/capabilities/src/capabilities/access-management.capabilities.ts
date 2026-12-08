import type { Capability } from '../types.js';

/**
 * What an organization is provisioned for. Its own `admin` reads its modules,
 * and whether each one's service is answering, on the back office's Módulos
 * screen — the first Consultas screen (ADR 0096). Provisioning itself is an
 * operator act through the seed until a module needs activating (ADR 0078 §4).
 */
export const accessManagementCapabilities: readonly Capability[] = [
  {
    id: 'access-management:entitlement:read',
    oda: 'TMFC035',
    entities: ['access-management:entitlement'],
    permissions: ['access-management:entitlement:read'],
    screens: ['page:/account/modules'],
    status: 'implemented',
    verticals: 'all',
  },
  // A shop staffs itself (ADR 0098): its admin writes the shop's own roles,
  // within its modules and what the admin holds, and assigns them to staff.
  {
    id: 'access-management:role:write',
    oda: 'TMFC035',
    entities: ['access-management:role'],
    permissions: [
      'access-management:role:read',
      'access-management:role:write',
      'access-management:role:delete',
    ],
    screens: ['master:role'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'access-management:role:set-permissions',
    oda: 'TMFC035',
    entities: ['access-management:role'],
    permissions: ['access-management:role:set-permissions'],
    screens: ['master:role'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'access-management:membership:assign-roles',
    oda: 'TMFC035',
    entities: ['access-management:membership'],
    permissions: [
      'access-management:membership:read',
      'access-management:membership:assign-roles',
    ],
    screens: ['master:membership'],
    status: 'implemented',
    verticals: 'all',
  },
];
