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
];
