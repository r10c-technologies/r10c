import type { Capability } from '../types.js';

export const salesManagementCapabilities: readonly Capability[] = [
  {
    id: 'sales-management:sales-channel:sell',
    oda: null,
    entities: [
      'sales-management:sales-channel',
      'order-management:product-order',
    ],
    permissions: ['sales-management:sales-channel:sell'],
    screens: ['wizard:counter-sale'],
    status: 'implemented',
    verticals: 'all',
  },
  // A vendor's own customers, their prices and their account (ADR 0088). The
  // hardware and leather-goods sellers asked for both (Discussion #613).
  {
    id: 'sales-management:customer:write',
    oda: null,
    entities: ['sales-management:customer'],
    permissions: ['sales-management:customer:write'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:customer:set-prices',
    oda: null,
    entities: ['sales-management:customer'],
    permissions: ['sales-management:customer:set-prices'],
    screens: ['master:customer', 'wizard:counter-sale'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:customer:set-credit-limit',
    oda: null,
    entities: [
      'sales-management:customer',
      'sales-management:customer-account',
    ],
    permissions: ['sales-management:customer:set-credit-limit'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:customer:record-payment',
    oda: null,
    entities: [
      'sales-management:customer',
      'sales-management:customer-account',
      'sales-management:account-movement',
    ],
    permissions: ['sales-management:customer:record-payment'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:account-movement:read',
    oda: null,
    entities: [
      'sales-management:account-movement',
      'sales-management:customer-account',
    ],
    permissions: ['sales-management:account-movement:read'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
];
