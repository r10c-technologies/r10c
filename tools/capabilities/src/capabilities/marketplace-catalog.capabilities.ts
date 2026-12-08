import type { Capability } from '../types.js';

// The storefront filters by the buyer's phone (plan 1.17, #641).
export const marketplaceCatalogCapabilities: readonly Capability[] = [
  {
    id: 'marketplace-catalog:published-offering:filter-by-device',
    oda: 'TMFC001',
    entities: [
      'marketplace-catalog:published-offering',
      'catalog-reference:device-model',
    ],
    permissions: [],
    screens: ['storefront:category', 'storefront:search'],
    status: 'implemented',
    member: 'fitsDeviceModelIds',
    verticals: ['phone-accessories'],
  },
  // The operator takes an offering off the storefront, and lets it back
  // (ADR 0099). A shop reads why on its own offering.
  {
    id: 'marketplace-catalog:offering-hold:write',
    oda: 'TMFC001',
    entities: [
      'marketplace-catalog:offering-hold',
      'marketplace-catalog:published-offering',
    ],
    permissions: ['marketplace-catalog:offering-hold:write'],
    screens: ['operation:offering-hold'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'marketplace-catalog:offering-hold:release',
    oda: 'TMFC001',
    entities: ['marketplace-catalog:offering-hold'],
    permissions: ['marketplace-catalog:offering-hold:release'],
    screens: ['operation:offering-hold'],
    status: 'implemented',
    verticals: 'all',
  },
];
