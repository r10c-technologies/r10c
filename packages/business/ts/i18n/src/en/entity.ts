type EsEntity = typeof import('../es/entity').entity;

export const entity: EsEntity = {
  configuration: {
    form: {
      editTitle: 'Edit parameter',
      newTitle: 'New parameter',
    },
    label: 'Parameter',
    plural: 'Configuration',
    fields: {
      id: 'ID',
      service: 'Service',
      groupName: 'Group',
      key: 'Key',
      value: 'Value',
      isSecret: 'Secret',
      updatedAt: 'Updated at',
      updatedBy: 'Updated by',
    },
  },
  'product-specification': {
    readOnly:
      'This version is released and frozen. Create a new version to change it.',
    form: {
      brandEmbedded: 'Brand (embedded)',
      categoryForeign: 'Category (foreign key)',
      editTitle: 'Edit product',
      newTitle: 'New product',
    },
    label: 'Product',
    plural: 'Products',
    counts: {
      media_one: '{{count}} image',
      media_other: '{{count}} images',
      characteristics_one: '{{count}} characteristic',
      characteristics_other: '{{count}} characteristics',
    },
    fields: {
      id: 'ID',
      code: 'Code',
      name: 'Name',
      description: 'Description',
      brand: 'Brand',
      category: 'Category',
      media: 'Images',
      fitsDeviceModelIds: 'Compatible phones',
      specKey: 'Series',
      version: 'Version',
      lifecycleStatus: 'Status',
      validFrom: 'Released at',
      validTo: 'Withdrawn at',
      contentHash: 'Content hash',
      characteristics: 'Characteristics',
    },
    values: {
      lifecycleStatus: {
        'in-design': 'In design',
        active: 'Active',
        retired: 'Retired',
        obsolete: 'Obsolete',
      },
    },
    useCases: {
      release: 'Release',
      releaseConfirm:
        'This version becomes the one on sale and is frozen: to change it later you revise it into a new version. The previous active version is retired.',
      revise: 'New version',
      retire: 'Retire',
      retireConfirm:
        'No new offering can use this version. Offerings already using it keep selling.',
      obsolete: 'Mark obsolete',
      obsoleteConfirm:
        'This version is kept for the orders that name it, and can no longer be used.',
      setCharacteristics: 'Set characteristics',
    },
  },
  'price-tier': {
    fields: {
      from: 'From',
      amount: 'Price',
    },
  },
  'kit-component': {
    fields: {
      offeringId: 'Product',
      quantity: 'Quantity',
      stockOfferingId: 'Takes stock from',
      stockUnit: 'Stock unit',
      stockQuantity: 'Stock per kit',
    },
  },
  'variant-value': {
    fields: {
      axis: 'Attribute',
      value: 'Value',
    },
    values: {
      axis: {
        color: 'Colour',
        size: 'Size',
        finish: 'Finish',
        capacity: 'Capacity',
      },
    },
  },
  'media-reference': {
    fields: {
      url: 'Image URL',
      alt: 'Image description',
    },
  },
  'reference-status': {
    active: 'Active',
    retired: 'Retired',
  },
  'device-model': {
    form: {
      editTitle: 'Edit phone model',
      newTitle: 'New phone model',
    },
    label: 'Phone model',
    plural: 'Phone models',
    fields: {
      id: 'ID',
      code: 'Code',
      name: 'Name',
      maker: 'Maker',
      status: 'Status',
    },
    useCases: {
      restore: 'Restore',
      retire: 'Retire',
      retireConfirm:
        'These models will no longer be offered when classifying products. Offerings already published with them do not change.',
    },
  },
  'product-brand': {
    form: {
      editTitle: 'Edit brand',
      newTitle: 'New brand',
    },
    label: 'Brand',
    plural: 'Brands',
    fields: {
      id: 'ID',
      code: 'Code',
      name: 'Name',
      description: 'Description',
      website: 'Website',
      status: 'Status',
    },
    useCases: {
      restore: 'Restore',
      retire: 'Retire',
      retireConfirm:
        'These brands will stop being offered when classifying products. Offerings already published under them are unchanged.',
    },
  },
  'product-category': {
    form: {
      editTitle: 'Edit category',
      newTitle: 'New category',
    },
    label: 'Category',
    plural: 'Categories',
    fields: {
      id: 'ID',
      code: 'Code',
      name: 'Name',
      description: 'Description',
      status: 'Status',
      parentId: 'Parent category',
    },
    useCases: {
      restore: 'Restore',
      retire: 'Retire',
      retireConfirm:
        'These categories will stop being offered when classifying products and will leave the browse tree. Offerings already published under them are unchanged.',
    },
  },
  'user-identity': {
    label: 'User',
    plural: 'Users',
    useCases: {
      revokeSessions: 'End all sessions',
      revokeSessionsConfirm:
        'Every session this user holds will be ended on all their devices. They will be notified by email.',
      updateAspects: 'Change role and status',
      signOutOthers: 'Sign out my other sessions',
      signOutOthersKeywords: 'logout, revoke, devices, cerrar sesion',
      signOutOthersConfirm:
        'Every session you have on other devices and browsers will end. This one stays open.',
      switchOrganization: 'Switch organization',
      switchOrganizationKeywords:
        'organization, switch, cambiar, organizacion, company',
    },
    fields: {
      id: 'ID',
      displayName: 'Display name',
      status: 'Status',
      role: 'Role',
      identifiers: 'Identifiers',
    },
    values: {
      role: {
        user: 'User',
        admin: 'Admin',
        'super-admin': 'Super admin',
      },
      status: {
        active: 'Active',
        suspended: 'Suspended',
        disabled: 'Disabled',
      },
    },
  },
  'entity-identifier': {
    label: 'Identifier',
    plural: 'Identifiers',
    fields: {
      id: 'ID',
      userId: 'User ID',
      type: 'Type',
      value: 'Value',
      provider: 'Provider',
      verified: 'Verified',
    },
    values: {
      type: {
        email: 'Email',
        username: 'Username',
        phone: 'Phone',
        oauth: 'OAuth',
        'external-subject': 'External subject',
      },
    },
  },
  'user-device': {
    label: 'Device',
    plural: 'Devices',
    useCases: {
      signOutSession: 'Sign out this session',
      signOutSessionConfirm:
        'The session on this device ends, and whoever uses it has to sign in again. If it is this one, you are signed out now.',
    },
    fields: {
      id: 'ID',
      userId: 'User ID',
      deviceId: 'Device ID',
      browser: 'Browser',
      os: 'Operating system',
      type: 'Type',
      lastIp: 'Last IP',
      firstSeenAt: 'First seen',
      lastSeenAt: 'Last seen',
    },
  },
  organization: {
    label: 'Organization',
    plural: 'Organizations',
    useCases: {
      setFiscalIdentity: 'Save fiscal details',
      setPaymentLinkAcceptance: 'Save payment links',
      setWhatsappNumber: 'Save WhatsApp',
    },
    fields: {
      id: 'ID',
      name: 'Name',
      slug: 'Slug',
      status: 'Status',
      taxId: 'Tax ID (NIT)',
      legalName: 'Legal name',
      taxRegime: 'Tax regime',
      establishmentCode: 'Establishment code',
      acceptsPaymentLink: 'Takes payment links',
      whatsappNumber: 'WhatsApp',
      sampleStore: 'Sample store',
      updatedAt: 'Last updated',
    },
    values: {
      taxRegime: {
        general: 'General VAT',
        'small-taxpayer': 'Small taxpayer',
        simplified: 'Optional simplified',
      },
      status: {
        active: 'Active',
        suspended: 'Suspended',
        archived: 'Archived',
      },
    },
  },
  individual: {
    label: 'Person',
    plural: 'People',
    fields: {
      id: 'ID',
      fullName: 'Full name',
      userId: 'User ID',
    },
  },
  'party-role': {
    label: 'Party role',
    plural: 'Party roles',
    fields: {
      id: 'ID',
      partyId: 'Party ID',
      role: 'Role',
      organizationId: 'Organization ID',
    },
    values: {
      role: {
        customer: 'Customer',
        vendor: 'Vendor',
        operator: 'Operator',
      },
    },
  },
  membership: {
    label: 'Membership',
    plural: 'Memberships',
    fields: {
      id: 'ID',
      partyId: 'Party ID',
      organizationId: 'Organization ID',
      roleIds: 'Roles',
      isDefault: 'Default',
    },
  },
  role: {
    label: 'Role',
    plural: 'Roles',
    fields: {
      id: 'ID',
      organizationId: 'Organization ID',
      name: 'Name',
      permissions: 'Permissions',
    },
  },
  entitlement: {
    label: 'Entitlement',
    plural: 'Entitlements',
    fields: {
      id: 'ID',
      organizationId: 'Organization ID',
      domains: 'Modules',
    },
  },
  'dictionary-term': {
    label: 'Dictionary term',
    plural: 'Dictionary terms',
    fields: {
      id: 'ID',
      code: 'Code',
      label: 'Name',
      valueType: 'Value type',
      values: 'Values',
      unit: 'Unit',
      appliesToCategories: 'Categories',
    },
  },
  'published-vendor': {
    label: 'Published vendor',
    plural: 'Published vendors',
    fields: {
      id: 'ID',
      vendorId: 'Vendor ID',
      displayName: 'Seller',
      announcedAt: 'Announced at',
      acceptsCod: 'Accepts cash on delivery',
      holdsStock: 'Holds stock',
      acceptsLink: 'Takes payment links',
      whatsappNumber: 'WhatsApp',
      sampleStore: 'Sample store',
      taxId: 'Tax ID (NIT)',
      legalName: 'Legal name',
      taxRegime: 'Tax regime',
      establishmentCode: 'Establishment code',
    },
  },
  'published-offering': {
    label: 'Published offering',
    plural: 'Published offerings',
    useCases: {
      // In design (ADR 0082): the capability register already names it.
      filterByDevice: 'Filter by device',
    },
    counts: {
      characteristics_one: '{{count}} characteristic',
      characteristics_other: '{{count}} characteristics',
      tiers_one: '{{count}} tier',
      tiers_other: '{{count}} tiers',
      media_one: '{{count}} image',
      media_other: '{{count}} images',
      variantValues_one: '{{count}} attribute',
      variantValues_other: '{{count}} attributes',
      kitComponents_one: '{{count}} component',
      kitComponents_other: '{{count}} components',
    },
    fields: {
      id: 'ID',
      sku: 'SKU',
      offeringId: 'Offering ID',
      vendorId: 'Vendor ID',
      name: 'Name',
      amount: 'Amount',
      currency: 'Currency',
      pricePer: 'Price per',
      tiers: 'Volume prices',
      amountPerThousand: 'Amount per thousand',
      saleUnit: 'Sale unit',
      quantityStep: 'Sold in steps of',
      quantityMinimum: 'Minimum quantity',
      stockOfferingId: 'Draws its stock from',
      stockFactor: 'Base units per one',
      specKey: 'Specification series',
      variantGroup: 'Product it is a variant of',
      variantValues: 'Variant',
      kitComponents: 'Kit contents',
      kitSize: 'Products in the kit',
      suggestedOfferingIds: 'Suggested with it',
      characteristics: 'Characteristics',
      characteristicTokens: 'Characteristic filters',
      searchText: 'Search text',
      stockUnit: 'Base unit',
      availableHint: 'Availability hint',
      publishedAt: 'Published at',
      specificationId: 'Product version ID',
      specificationVersion: 'Product version',
      code: 'Reference',
      description: 'Description',
      brandId: 'Brand ID',
      fitsDeviceModelIds: 'Compatible phones',
      categoryId: 'Category ID',
      media: 'Images',
    },
  },
  'checkout-group': {
    // Opened by the checkout flow, never by a person; a buyer reads it as their
    // receipt across sellers, and a vendor never reads it at all.
    form: {
      editTitle: 'Checkout',
      newTitle: 'Checkout',
    },
    label: 'Checkout',
    plural: 'Checkouts',
    counts: {
      totals_one: '{{count}} total',
      totals_other: '{{count}} totals',
      contact_one: '{{count}} contact',
      contact_other: '{{count}} contacts',
    },
    fields: {
      id: 'ID',
      number: 'Number',
      buyerId: 'Buyer ID',
      orderIds: 'Orders',
      totals: 'Totals',
      total: {
        amount: 'Amount',
        currency: 'Currency',
      },
      placedAt: 'Placed at',
      cancelDigest: 'Cancel digest',
      cancelWindowEndsAt: 'Cancel window ends at',
      receiptEndsAt: 'Receipt available until',
      accessDigest: 'Access link digest',
      accessExpiresAt: 'Access link valid until',
      accessSentAt: 'Access link sent',
      contact: 'Contact and delivery',
      buyer: {
        name: 'Name',
        phone: 'Phone',
        email: 'Email',
        departamento: 'Departamento',
        municipio: 'Municipio',
        zona: 'Zona',
        addressLine: 'Address',
        reference: 'Reference',
      },
      locale: 'Language',
      redactedAt: 'Personal details removed on',
    },
    useCases: {
      sendAccessLink: 'Send an access link',
    },
  },
  'product-order': {
    // ⚠️ A form title for a record nobody creates by hand, exactly as
    // `stock-item` carries one. `newTitle` is the catalog gate
    // `EntityCatalogKey` reads, not a promise that a New button exists: no role
    // holds `product-order:write`, the write takes a crossing token and no
    // session, and the served descriptor withholds Save.
    form: {
      editTitle: 'Order',
      newTitle: 'Order',
    },
    label: 'Order',
    plural: 'Orders',
    counts: {
      item: {
        kitComponents_one: '{{count}} component',
        kitComponents_other: '{{count}} components',
      },
      items_one: '{{count}} line',
      items_other: '{{count}} lines',
      paymentEvidence_one: '{{count}} receipt',
      paymentEvidence_other: '{{count}} receipts',
    },
    fields: {
      id: 'ID',
      number: 'Number',
      buyerId: 'Buyer ID',
      vendorId: 'Vendor',
      groupId: 'Checkout',
      paymentMethod: 'Payment',
      status: 'Status',
      items: 'Lines',
      /**
       * One line's members. `items` is a `composition`, so the detail grid
       * takes its columns from `OrderItem`'s metadata and needs these keys —
       * nested under the master because a line is not an entity and has no
       * `@entity({ key })` of its own to hang them off.
       */
      item: {
        offeringId: 'Offering ID',
        name: 'Sold as',
        description: 'Description as sold',
        specificationId: 'Product version ID',
        specificationVersion: 'Product version',
        saleUnit: 'Unit',
        pricePer: 'Price per',
        tierFrom: 'Volume price from',
        stockOfferingId: 'Taken from',
        stockUnit: 'Base unit',
        stockQuantity: 'Taken from stock',
        kitComponents: 'Kit contents',
        lineTotal: 'Line total',
        quantity: 'Quantity',
        amount: 'Amount',
        currency: 'Currency',
        reservationId: 'Reservation ID',
        kind: 'Kind',
        taxTreatment: 'Tax treatment',
        taxRate: 'VAT rate',
        taxableBase: 'Taxable base',
        taxAmount: 'VAT',
      },
      paymentEvidence: 'Payment receipts',
      /** The members of one attached receipt (ADR 0081 §6). */
      evidence: {
        id: 'Receipt ID',
        objectKey: 'File',
        contentType: 'File type',
        byteSize: 'Size',
        sha256: 'SHA-256 fingerprint',
        attachedBy: 'Attached by',
        attachedAt: 'Attached on',
        redactedAt: 'Deleted on',
      },
      channel: 'Sales channel',
      placedAt: 'Placed at',
      paidAt: 'Paid at',
      paymentDueAt: 'Payment due by',
      paymentReference: 'Authorization number',
      paymentConfirmedBy: 'Payment confirmed by',
      paymentConfirmedAt: 'Payment confirmed at',
      paymentLinkUrl: 'Payment link',
      paymentLinkProviderKey: 'Link provider key',
      paymentLinkProviderName: 'Link provider',
      paymentLinkSetBy: 'Link set by',
      paymentLinkSetAt: 'Link set at',
      courierName: 'Courier',
      trackingNumber: 'Tracking number',
      trackingUrl: 'Tracking',
      dispatchedAt: 'Dispatched at',
      fulfilledAt: 'Delivered at',
      cancelCause: 'Cancelled because',
      sellerTaxId: 'Seller tax ID (NIT)',
      sellerLegalName: 'Seller legal name',
      sellerTaxRegime: 'Seller tax regime',
      sellerEstablishmentCode: 'Establishment',
      buyerTaxIdType: 'Buyer identification',
      buyerTaxId: 'Buyer NIT or CUI',
      buyerTaxName: 'Name on the invoice',
      netAmount: 'Subtotal before VAT',
      taxAmount: 'VAT',
      totalAmount: 'Total',
      currency: 'Currency',
      // The FEL document that certifies the sale, and its annulment (#668).
      fiscalDocumentType: 'Document type',
      fiscalAuthorization: 'FEL authorization',
      fiscalSeries: 'Series',
      fiscalNumber: 'Document number',
      fiscalCertifiedAt: 'Certified at',
      fiscalVoidAuthorization: 'Void authorization',
      fiscalVoidedAt: 'Voided at',
      fiscalAttemptAt: 'Last certification attempt',
      fiscalFailure: 'Last refusal reason',
    },
    values: {
      fiscalDocumentType: {
        FACT: 'Invoice (FACT)',
        FPEQ: 'Small-taxpayer invoice (FPEQ)',
      },
      buyerTaxIdType: {
        nit: 'NIT',
        cui: 'CUI (DPI)',
        cf: 'Final consumer (CF)',
      },
      item: {
        kind: { good: 'Good', service: 'Service' },
        taxTreatment: { taxed: 'Taxed', exempt: 'Exempt' },
      },
      status: {
        pending: 'Pending',
        'awaiting-payment': 'Awaiting payment',
        paid: 'Paid',
        confirmed: 'Confirmed',
        cancelling: 'Cancelling',
        dispatched: 'Dispatched',
        fulfilled: 'Fulfilled',
        cancelled: 'Cancelled',
      },
      paymentMethod: {
        card: 'Card',
        cash: 'Cash',
        cod: 'Cash on delivery',
        link: 'Payment link',
      },
    },
    useCases: {
      confirmPayment: 'Confirm payment',
      setPaymentLink: 'Set payment link',
      attachPaymentEvidence: 'Attach payment receipt',
      cancel: 'Cancel order',
      cancelConfirm:
        'The buyer will be refunded and the units will go back into your stock. This cannot be undone: charging again is a new purchase.',
    },
  },
  payment: {
    label: 'Payment',
    plural: 'Payments',
    fields: {
      id: 'ID',
      groupId: 'Checkout ID',
      amount: 'Amount',
      currency: 'Currency',
      status: 'Status',
      paymentMethod: 'Payment method',
      channelId: 'Channel ID',
      providerReference: 'Provider reference',
    },
    values: {
      status: {
        pending: 'Pending',
        authorized: 'Authorized',
        captured: 'Captured',
        failed: 'Failed',
      },
      method: {
        cash: 'Cash',
        card: 'Card',
        voucher: 'Voucher',
        transfer: 'Transfer',
        cod: 'Cash on delivery',
        link: 'Payment link',
      },
    },
  },
  'payment-allocation': {
    label: 'Payment allocation',
    plural: 'Payment allocations',
    fields: {
      id: 'ID',
      paymentId: 'Payment ID',
      groupId: 'Checkout ID',
      orderId: 'Order ID',
      vendorId: 'Vendor ID',
      authorized: 'Authorized',
      captured: 'Captured',
      refunded: 'Refunded',
      currency: 'Currency',
      paymentMethod: 'Payment method',
      taxableBase: 'Taxable base',
      taxAmount: 'VAT',
      taxRegime: 'Seller tax regime',
    },
  },
  refund: {
    label: 'Refund',
    plural: 'Refunds',
    fields: {
      id: 'ID',
      allocationId: 'Allocation ID',
      orderId: 'Order ID',
      amount: 'Amount',
      currency: 'Currency',
      status: 'Status',
      providerReference: 'Provider reference',
      decidedAt: 'Decided at',
      taxableBase: 'Taxable base',
      taxAmount: 'VAT',
    },
    values: {
      status: {
        pending: 'Pending',
        refunded: 'Refunded',
        failed: 'Failed',
      },
    },
  },
  agreement: {
    form: {
      editTitle: 'Edit agreement',
      newTitle: 'New agreement',
    },
    label: 'Agreement',
    plural: 'Agreements',
    fields: {
      id: 'ID',
      vendorId: 'Vendor',
      commissionBasisPoints: 'Commission (basis points)',
      channelCommissionBasisPoints: 'Commission per channel (basis points)',
      effectiveFrom: 'Effective from',
    },
  },
  'commission-entry': {
    form: {
      editTitle: 'Commission entry',
      newTitle: 'Commission entry',
    },
    label: 'Commission entry',
    plural: 'Commission entries',
    fields: {
      collectedBy: 'Collected by',
      id: 'ID',
      orderId: 'Order ID',
      vendorId: 'Vendor',
      saleAmount: 'Sale amount',
      commissionAmount: 'Commission amount',
      currency: 'Currency',
      occurredAt: 'Sale date',
      runId: 'Settlement run',
      kind: 'Kind',
    },
    values: {
      collectedBy: {
        platform: 'Platform',
        vendor: 'Vendor',
      },
      kind: {
        sale: 'Sale',
        reversal: 'Reversal',
      },
    },
  },
  'settlement-run': {
    form: {
      editTitle: 'Settlement run',
      newTitle: 'Settlement run',
    },
    label: 'Settlement run',
    plural: 'Settlement runs',
    fields: {
      id: 'ID',
      periodStart: 'Period start',
      periodEnd: 'Period end',
      period: 'Period',
      status: 'Status',
    },
    values: {
      status: {
        open: 'Open',
        calculated: 'Calculated',
        paid: 'Paid',
        cancelled: 'Cancelled',
      },
    },
  },
  'vendor-payout': {
    form: {
      editTitle: 'Vendor payout',
      newTitle: 'Vendor payout',
    },
    label: 'Vendor payout',
    plural: 'Vendor payouts',
    useCases: {
      disburse: 'Pay the vendor',
    },
    fields: {
      id: 'ID',
      runId: 'Settlement run',
      vendorId: 'Vendor',
      amount: 'Amount',
      currency: 'Currency',
    },
  },
  /**
   * The sale units (ADR 0082), in one place: the offering, its published
   * copy, the stock ledger and the order all name the same unit.
   */
  'sale-unit': {
    name: {
      UN: 'Unit',
      PAR: 'Pair',
      M: 'Metre',
      YD: 'Yard',
      FT: 'Foot',
      M2: 'Square metre',
      FT2: 'Square foot',
      DM2: 'Square decimetre',
      KG: 'Kilogram',
      LB: 'Pound',
      L: 'Litre',
      GAL: 'Gallon',
    },
    symbol: {
      UN: 'pcs',
      PAR: 'pr',
      M: 'm',
      YD: 'yd',
      FT: 'ft',
      M2: 'm²',
      FT2: 'ft²',
      DM2: 'dm²',
      KG: 'kg',
      LB: 'lb',
      L: 'L',
      GAL: 'gal',
    },
  },
  'product-offering': {
    form: {
      editTitle: 'Edit product offering',
      newTitle: 'New product offering',
    },
    label: 'Product offering',
    plural: 'Product offerings',
    counts: {
      variantValues_one: '{{count}} attribute',
      variantValues_other: '{{count}} attributes',
      kitComponents_one: '{{count}} component',
      kitComponents_other: '{{count}} components',
      media_one: '{{count}} image',
      media_other: '{{count}} images',
      characteristicValues_one: '{{count}} value',
      characteristicValues_other: '{{count}} values',
    },
    fields: {
      id: 'ID',
      sku: 'SKU',
      name: 'Name',
      specificationId: 'Specification',
      status: 'Status',
      statusChangedAt: 'Last status change',
      saleUnit: 'Sale unit',
      quantityStep: 'Sold in steps of',
      quantityMinimum: 'Minimum quantity',
      stockOfferingId: 'Draws its stock from',
      stockFactor: 'Base units per one',
      variantValues: 'Variant',
      kitComponents: 'Kit contents',
      kitSize: 'Products in the kit',
      suggestedOfferingIds: 'Suggested with it',
      characteristicValues: 'Characteristics',
      media: 'Own pictures',
    },
    values: {
      status: {
        draft: 'Draft',
        'pending-review': 'Pending review',
        published: 'Published',
        unpublished: 'Unpublished',
      },
    },
    useCases: {
      publish: 'Publish',
      setSaleUnit: 'Set the sale unit',
      drawOnStock: 'Sell a presentation from the same stock',
      setKit: 'Sell as a kit',
      setSuggestions: 'Suggest with it',
      setCharacteristicValues: 'State characteristics',
      setVariant: 'Set the variant',
      publishConfirm:
        'The offering becomes visible in the storefront at its current price. Publishing again replaces what was shown before, in full.',
      unpublish: 'Unpublish',
      unpublishConfirm:
        'The offering stops being visible in the storefront and is removed from the published catalog. Your own copy is kept: you can publish it again.',
    },
    related: {
      price: 'Price',
      image: 'Image',
      available: 'Available',
    },
  },
  'catalog-import': {
    label: 'Catalog import',
    plural: 'Catalog imports',
    // A record of what a sheet did: read, never edited, so its title names
    // it rather than offering to edit it (#786).
    form: {
      editTitle: 'Catalog import',
      newTitle: 'New catalog import',
    },
    counts: {
      rejections_one: '{{count}} rejected row',
      rejections_other: '{{count}} rejected rows',
    },
    fields: {
      id: 'ID',
      fileName: 'File',
      mode: 'Mode',
      status: 'Result',
      importedAt: 'Imported',
      rowCount: 'Rows',
      createdCount: 'Created',
      updatedCount: 'Updated',
      rejectedCount: 'Rejected',
      rejections: 'Rejected rows',
    },
    rejection: {
      rowNumber: 'Row',
      code: 'Reason',
      column: 'Column',
    },
    values: {
      mode: {
        draft: 'As drafts',
        publish: 'Published',
      },
      status: {
        completed: 'Complete',
        partial: 'With rejected rows',
      },
    },
    useCases: {
      import: 'Import catalog',
    },
  },
  'product-offering-price': {
    form: {
      editTitle: 'Edit price',
      newTitle: 'New price',
    },
    label: 'Offering price',
    plural: 'Offering prices',
    counts: {
      tiers_one: '{{count}} tier',
      tiers_other: '{{count}} tiers',
    },
    fields: {
      id: 'ID',
      offeringId: 'Product',
      amount: 'Amount',
      currency: 'Currency',
      pricePer: 'Price per',
      tiers: 'Volume prices',
    },
    useCases: {
      setPriceTiers: 'Set volume prices',
    },
  },
  characteristic: {
    fields: {
      code: 'Code',
      label: 'Name',
      valueType: 'Value type',
      termId: 'Dictionary term',
      choices: 'Choices',
      unit: 'Unit',
      required: 'Required',
    },
    values: {
      valueType: {
        string: 'Text',
        number: 'Number',
        boolean: 'Yes/No',
        enum: 'List of choices',
      },
    },
  },
  'characteristic-value': {
    fields: {
      code: 'Characteristic',
      value: 'Value',
    },
  },
  'sales-channel': {
    form: {
      editTitle: 'Edit sales channel',
      newTitle: 'New sales channel',
    },
    label: 'Sales channel',
    plural: 'Sales channels',
    fields: {
      id: 'ID',
      name: 'Name',
      type: 'Type',
      status: 'Status',
    },
    values: {
      type: {
        storefront: 'Storefront',
        counter: 'Counter',
        phone: 'Phone',
        external: 'External',
      },
      status: {
        active: 'Active',
        inactive: 'Inactive',
      },
    },
    useCases: {
      sell: 'Sell through this channel',
    },
  },
  'stock-item': {
    // ⚠️ A form title for a record nobody creates by hand. `newTitle` is the
    // catalog gate `EntityCatalogKey` reads, not a promise that a New button
    // exists: there is no `stock-item:write` grant and no save route, so the
    // served descriptor withholds Save and the screen is read-only.
    form: {
      editTitle: 'Stock item',
      newTitle: 'Stock item',
    },
    label: 'Stock item',
    plural: 'Stock items',
    fields: {
      id: 'ID',
      offeringId: 'Product',
      unit: 'Unit',
      onHand: 'On hand',
      reserved: 'Reserved',
      available: 'Available',
    },
  },
  'stock-movement': {
    // The one write surface in this domain: a movement, with a signed quantity
    // and a reason. Recording one is how a total moves.
    form: {
      editTitle: 'Stock movement',
      newTitle: 'Record movement',
    },
    label: 'Stock movement',
    plural: 'Stock movements',
    fields: {
      id: 'ID',
      offeringId: 'Product',
      unit: 'Unit',
      quantity: 'Quantity',
      reason: 'Reason',
      occurredAt: 'Occurred at',
      causeType: 'Cause',
      causeId: 'Cause reference',
    },
    values: {
      reason: {
        receipt: 'Receipt',
        sale: 'Sale',
        cancellation: 'Cancellation',
        return: 'Return',
        adjustment: 'Adjustment',
      },
      causeType: {
        manual: 'Manual',
        reservation: 'Reservation',
        'product-order': 'Order',
      },
    },
  },
  reservation: {
    // Written by the checkout crossing, never by a person — so this titles a
    // record being read, and the "new" case never arises.
    form: {
      editTitle: 'Reservation',
      newTitle: 'Reservation',
    },
    label: 'Reservation',
    plural: 'Reservations',
    fields: {
      id: 'ID',
      offeringId: 'Product',
      unit: 'Unit',
      quantity: 'Quantity',
      status: 'Status',
      expiresAt: 'Expires at',
    },
    values: {
      status: {
        held: 'Held',
        converted: 'Converted',
        released: 'Released',
      },
    },
  },
  'shipping-order': {
    // Opened by a flow once a checkout commits, never by a person — so this
    // titles a record being read; the vendor moves it with the verbs below.
    form: {
      editTitle: 'Shipment',
      newTitle: 'Shipment',
    },
    label: 'Shipment',
    plural: 'Shipments',
    counts: {
      line: {
        kitComponents_one: '{{count}} component',
        kitComponents_other: '{{count}} components',
      },
      destination_one: '{{count}} address',
      destination_other: '{{count}} addresses',
      lines_one: '{{count}} line',
      lines_other: '{{count}} lines',
    },
    fields: {
      id: 'ID',
      orderId: 'Order',
      orderNumber: 'Order number',
      destination: 'Delivery',
      recipient: {
        name: 'Recipient',
        phone: 'Phone',
        departamento: 'Departamento',
        municipio: 'Municipio',
        zona: 'Zona',
        addressLine: 'Address',
        reference: 'Reference',
      },
      redactedAt: 'Delivery details removed on',
      groupId: 'Checkout',
      flowId: 'Flow',
      paymentMethod: 'Payment',
      amountDue: 'Due on delivery',
      taxableBase: 'Taxable base',
      taxAmount: 'Tax',
      taxRegime: 'Tax regime',
      currency: 'Currency',
      lines: 'Lines',
      line: {
        offeringId: 'Product',
        name: 'Sold as',
        unit: 'Unit',
        quantity: 'Quantity',
        stockOfferingId: 'Taken from',
        stockUnit: 'Base unit',
        stockQuantity: 'Taken from stock',
        kitComponents: 'Kit contents',
      },
      status: 'Status',
      dispatchedAt: 'Dispatched at',
      deliveredAt: 'Delivered at',
      refusedAt: 'Refused at',
      returnedAt: 'Returned at',
      withdrawnAt: 'Withdrawn at',
      courierKey: 'Courier key',
      courierName: 'Courier',
      trackingNumber: 'Tracking number',
      trackingUrl: 'Tracking',
      guideRecordedAt: 'Tracking recorded at',
    },
    values: {
      status: {
        'awaiting-dispatch': 'Awaiting dispatch',
        held: 'Held',
        dispatched: 'Dispatched',
        delivered: 'Delivered',
        refused: 'Refused',
        returned: 'Returned',
        withdrawn: 'Withdrawn',
      },
      paymentMethod: {
        card: 'Card',
        cash: 'Cash',
        cod: 'Cash on delivery',
        link: 'Payment link',
      },
    },
    useCases: {
      dispatch: 'Dispatch',
      dispatchConfirm:
        'The parcel is handed to the courier and the order can no longer be cancelled. Only a refusal at the door brings the goods back.',
      'record-delivery': 'Record delivery',
      'record-refusal': 'Record refusal',
      recordRefusalConfirm:
        'The buyer refused the parcel, so the order closes without a sale. This cannot be taken back; record the return once the parcel is with you.',
      'record-return': 'Record return',
      'record-guide': 'Record tracking number',
      recordReturnConfirm:
        'The returned goods go back into your stock and on sale again. This cannot be taken back.',
    },
  },
};
