import type { Capability } from '../types.js';

export const productConfigurationManagementCapabilities: readonly Capability[] =
  [
    {
      id: 'product-configuration-management:product-offering:publish',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-offering',
        'product-configuration-management:product-specification',
      ],
      permissions: [
        'product-configuration-management:product-offering:publish',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: 'all',
    },
    {
      id: 'product-configuration-management:product-offering:unpublish',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-offering'],
      permissions: [
        'product-configuration-management:product-offering:unpublish',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: 'all',
    },
    // Freeze a version in design; the version it replaces retires (ADR 0079 §1).
    {
      id: 'product-configuration-management:product-specification:release',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-specification'],
      permissions: [
        'product-configuration-management:product-specification:release',
      ],
      screens: ['master:product-specification'],
      status: 'implemented',
      verticals: 'all',
    },
    // Open the next version of an active one, in design.
    {
      id: 'product-configuration-management:product-specification:revise',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-specification'],
      permissions: [
        'product-configuration-management:product-specification:revise',
      ],
      screens: ['master:product-specification'],
      status: 'implemented',
      verticals: 'all',
    },
    // Withdraw the active version with no successor.
    {
      id: 'product-configuration-management:product-specification:retire',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-specification'],
      permissions: [
        'product-configuration-management:product-specification:retire',
      ],
      screens: ['master:product-specification'],
      status: 'implemented',
      verticals: 'all',
    },
    // Mark a retired version nothing published sells.
    {
      id: 'product-configuration-management:product-specification:obsolete',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-specification'],
      permissions: [
        'product-configuration-management:product-specification:obsolete',
      ],
      screens: ['master:product-specification'],
      status: 'implemented',
      verticals: 'all',
    },
    // Authoring an offering is plain CRUD, written here because the guides cite it.
    {
      id: 'product-configuration-management:product-offering:write',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-offering',
        'product-configuration-management:product-specification',
      ],
      permissions: ['product-configuration-management:product-offering:write'],
      screens: ['master:product-offering', 'wizard:product-setup'],
      status: 'implemented',
      verticals: 'all',
    },
    // ADR 0082 §3: what one of an offering is, until its first publication.
    {
      id: 'product-configuration-management:product-offering:set-sale-unit',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-offering'],
      permissions: [
        'product-configuration-management:product-offering:set-sale-unit',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['hardware', 'shoemaking-supplies'],
    },
    // ADR 0082 §7 (#673): a box or a roll is an offering of its own that draws
    // on its base offering's stock through a factor.
    {
      id: 'product-configuration-management:product-offering:draw-on-stock',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-offering',
        'stock-management:stock-item',
      ],
      permissions: [
        'product-configuration-management:product-offering:draw-on-stock',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['hardware', 'shoemaking-supplies'],
    },
    // ADR 0086 (#778): a kit sells several of a vendor's offerings at one
    // price, holding each component's stock at checkout.
    {
      id: 'product-configuration-management:product-offering:set-kit',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-offering',
        'stock-management:stock-item',
      ],
      permissions: [
        'product-configuration-management:product-offering:set-kit',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['hardware', 'phone-accessories'],
    },
    // ADR 0087 (#793): a vendor suggests what to buy with an offering, shown
    // before what the marketplace learned from orders.
    {
      id: 'product-configuration-management:product-offering:set-suggestions',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-offering'],
      permissions: [
        'product-configuration-management:product-offering:set-suggestions',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['hardware', 'phone-accessories', 'shoemaking-supplies'],
    },
    // ADR 0014 (#796): a vendor declares what a product of a version has, and
    // each offering states its values, validated against the version it pins.
    {
      id: 'product-configuration-management:product-specification:set-characteristics',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-specification',
        'catalog-reference:dictionary-term',
      ],
      permissions: [
        'product-configuration-management:product-specification:set-characteristics',
      ],
      screens: ['master:product-specification'],
      status: 'implemented',
      verticals: ['hardware', 'phone-accessories', 'shoemaking-supplies'],
    },
    {
      id: 'product-configuration-management:product-offering:set-characteristic-values',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-offering'],
      permissions: [
        'product-configuration-management:product-offering:set-characteristic-values',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['hardware', 'phone-accessories', 'shoemaking-supplies'],
    },
    // ADR 0085 (#772): a product is sold in variants, each an offering of
    // the same specification series with its own price and stock.
    {
      id: 'product-configuration-management:product-offering:set-variant',
      oda: 'TMFC001',
      entities: ['product-configuration-management:product-offering'],
      permissions: [
        'product-configuration-management:product-offering:set-variant',
      ],
      screens: ['master:product-offering'],
      status: 'implemented',
      verticals: ['phone-accessories', 'shoemaking-supplies'],
    },
    // ADR 0082 §8 (#674): a price steps down by quantity, for the whole line.
    {
      id: 'product-configuration-management:product-offering-price:set-price-tiers',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:product-offering-price',
        'product-configuration-management:product-offering',
      ],
      permissions: [
        'product-configuration-management:product-offering-price:set-price-tiers',
      ],
      screens: ['master:product-offering', 'master:product-offering-price'],
      status: 'implemented',
      verticals: 'all',
    },
    // ADR 0084 (Discussion #615): a vendor's catalog loaded from a sheet,
    // each row through the rules a form save meets, as drafts or on sale.
    {
      id: 'product-configuration-management:catalog-import:import',
      oda: 'TMFC001',
      entities: [
        'product-configuration-management:catalog-import',
        'product-configuration-management:product-specification',
        'product-configuration-management:product-offering',
        'product-configuration-management:product-offering-price',
      ],
      permissions: ['product-configuration-management:catalog-import:import'],
      screens: ['wizard:catalog-import', 'master:catalog-import'],
      status: 'implemented',
      verticals: 'all',
    },
  ];
