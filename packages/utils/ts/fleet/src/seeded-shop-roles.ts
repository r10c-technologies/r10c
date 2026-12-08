/**
 * The roles every seeded shop starts with (ADR 0098), by key: what auth-service
 * seeds in each, and what the demo register checks a member of staff can
 * reach. Each stays within what a shop's role may grant — auth-service's seed
 * spec fails one that does not.
 */
export const SEEDED_SHOP_ROLES = {
  cashier: {
    name: 'Cajero',
    permissions: [
      'product-configuration-management:*:read',
      'sales-management:*:read',
      'sales-management:sales-channel:sell',
      'sales-management:customer:record-payment',
      'sales-management:customer:send-statement',
      'order-management:product-order:read',
      'order-management:checkout-group:read',
      'stock-management:stock-item:read',
    ],
  },
  warehouse: {
    name: 'Bodega',
    permissions: [
      'stock-management:stock-item:read',
      'stock-management:stock-movement:read',
      'stock-management:stock-movement:write',
      'stock-management:reservation:read',
      'shipping-order-management:shipping-order:read',
      'shipping-order-management:shipping-order:record-guide',
      'shipping-order-management:shipping-order:dispatch',
      'shipping-order-management:shipping-order:record-delivery',
    ],
  },
  catalog: {
    name: 'Catálogo',
    permissions: [
      'product-configuration-management:*:read',
      'product-configuration-management:product-offering:write',
      'product-configuration-management:product-offering-price:write',
      'product-configuration-management:product-offering:publish',
      'product-configuration-management:product-offering:unpublish',
      'product-configuration-management:product-specification:write',
    ],
  },
} as const;

export type SeededShopRole = keyof typeof SEEDED_SHOP_ROLES;

/** The id of one of a shop's seeded roles. */
export const shopRoleId = (organizationId: string, role: SeededShopRole) =>
  `role-${organizationId}-${role}`;

/**
 * The first seeded shop's member of staff: on the `staff` rung, holding its
 * Cajero role and nothing else, so she sells at the till and cannot change a
 * price.
 */
export const SEEDED_STAFF = {
  userId: 'user-8',
  partyId: 'party-user-8',
  fullName: 'Mary Jackson',
  email: 'mary@example.com',
  role: 'cashier',
} as const satisfies {
  readonly role: SeededShopRole;
  readonly [key: string]: string;
};
