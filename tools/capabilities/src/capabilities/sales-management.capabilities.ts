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
  // ADR 0089 §6 (Discussion #613): a deposit — credit the customer holds from
  // a payment past the debt or a return — paid back in cash at the till.
  {
    id: 'sales-management:customer:refund-credit',
    oda: null,
    entities: [
      'sales-management:customer',
      'sales-management:customer-account',
      'sales-management:account-movement',
    ],
    permissions: ['sales-management:customer:refund-credit'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0091 §4 (Discussion #613): interest the receivables pass charged,
  // forgiven by the owner.
  {
    id: 'sales-management:customer:waive-interest',
    oda: null,
    entities: [
      'sales-management:customer',
      'sales-management:customer-account',
      'sales-management:account-movement',
    ],
    permissions: ['sales-management:customer:waive-interest'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0088 §9 (Discussion #613): the statement printed — the browser saves
  // it as PDF — or mailed to the address on file.
  {
    id: 'sales-management:customer:send-statement',
    oda: null,
    entities: [
      'sales-management:customer',
      'sales-management:customer-account',
      'sales-management:account-movement',
    ],
    permissions: ['sales-management:customer:send-statement'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0093 §3 (Discussion #613): a vendor invites a customer to link their
  // storefront account, and either side ends the link.
  {
    id: 'sales-management:customer:invite-buyer',
    oda: null,
    entities: ['sales-management:customer'],
    permissions: ['sales-management:customer:invite-buyer'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:customer:unlink-buyer',
    oda: null,
    entities: ['sales-management:customer'],
    permissions: ['sales-management:customer:unlink-buyer'],
    screens: ['master:customer'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0093 §3, §5: the signed-in buyer redeems an invitation, and ends a
  // link from Mi cuenta.
  {
    id: 'sales-management:buyer-link:redeem',
    oda: null,
    entities: ['sales-management:buyer-link', 'sales-management:customer'],
    permissions: ['sales-management:buyer-link:redeem'],
    screens: ['storefront:accountLink'],
    status: 'implemented',
    verticals: 'all',
  },
  {
    id: 'sales-management:buyer-link:unlink',
    oda: null,
    entities: ['sales-management:buyer-link', 'sales-management:customer'],
    permissions: ['sales-management:buyer-link:unlink'],
    screens: ['storefront:accountCredit'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0088 §8 (Discussion #613): a vendor's customers loaded from a sheet,
  // with their limits and what each already owed as the account's first line.
  {
    id: 'sales-management:customer-import:import',
    oda: null,
    entities: [
      'sales-management:customer-import',
      'sales-management:customer',
      'sales-management:customer-account',
      'sales-management:account-movement',
    ],
    permissions: ['sales-management:customer-import:import'],
    screens: ['wizard:customer-import', 'master:customer-import'],
    status: 'implemented',
    verticals: 'all',
  },
  // ADR 0088 §10 (#822): customers' own prices from a sheet of NIT, SKU and
  // price, each SKU resolved through the published projection, and a
  // customer's list downloaded as the sheet it loads from.
  {
    id: 'sales-management:customer-import:import-prices',
    oda: null,
    entities: ['sales-management:customer-import', 'sales-management:customer'],
    permissions: ['sales-management:customer-import:import-prices'],
    screens: [
      'wizard:customer-price-import',
      'master:customer-import',
      'master:customer',
    ],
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
