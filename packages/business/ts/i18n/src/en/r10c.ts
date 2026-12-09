type EsR10c = typeof import('../es/r10c').r10c;

export const r10c: EsR10c = {
  /**
   * The mail to a storefront buyer: the receipt and the one-time access link
   * (ADR 0076 §6).
   */
  mail: {
    receipt: {
      subject: 'Your order {{number}}',
      greeting: 'Hello {{name}},',
      intro:
        'Thank you for your purchase. Here is a summary of your order {{number}}.',
      sellerOrderNamed: 'Order {{number}} · {{seller}} · {{tender}}',
      sellerOrder: 'Order {{number}} · {{tender}}',
      line: '{{quantity}} × {{name}} — {{amount}}',
      orderTotal: 'Total for this order: {{amount}}',
      ivaIncluded: 'VAT included: {{amount}}',
      billedTo: 'Billed to: {{name}} · {{idType}} {{taxId}}',
      billedToCf: 'Billed to: Final consumer (CF)',
      total: 'Total: {{amount}}',
      deliveryHeading: 'Delivery',
    },
    returnDecision: {
      subjectAccepted: 'Your return for order {{number}} was accepted',
      subjectDeclined: 'Your return for order {{number}} was not accepted',
      accepted: 'The seller accepted your return for order {{number}}.',
      counter:
        'Take the products to the store. We refund you once they receive them.',
      pickup:
        'A courier will collect them at your delivery address. We refund you once they reach the store.',
      declined: 'The seller did not accept your return for order {{number}}.',
      reason: 'Reason: {{reason}}',
      closing: 'You can follow your order on your receipt.',
    },
    adjustment: {
      subject: 'The seller adjusted your order {{number}}',
      intro:
        'The seller measured your order {{number}} and the quantity changed. Review the adjustment before you pay:',
      line: '{{name}}: {{from}} → {{to}}',
      total: 'New total: {{amount}}',
      closing:
        'Accept or reject the adjustment on your receipt. If you reject it, your order stays as you placed it.',
    },
    access: {
      subject: 'Your link to see order {{number}}',
      intro: 'You asked for a link to see your order {{number}} again.',
      link: 'Open your order on any device with this link. It works once and expires in {{hours}} hours:',
      action: 'Open my order',
      notYou:
        'If you did not ask for this email, you can ignore it: nobody else received the link.',
    },
    // Una invitación a vincular la cuenta de la tienda (ADR 0093 §3).
    buyerInvite: {
      subject: '{{vendor}} invites you to buy on your account',
      subjectUnnamed: 'You are invited to buy on your account',
      greeting: 'Hello, {{name}}:',
      intro:
        '{{vendor}} invites you to link your store account to your customer account.',
      introUnnamed:
        'A seller invites you to link your store account to your customer account.',
      benefit:
        'You will see your prices and your balance, and can buy on account online.',
      action: 'Link your account here: {{url}}',
      expiry:
        'The link expires on {{date}}. If you did not expect this mail, ignore it.',
    },
    statement: {
      subject: 'Your statement with {{vendor}}',
      subjectUnnamed: 'Your statement',
      greeting: 'Hello, {{name}}:',
      intro: 'This is your statement with {{vendor}} as of {{date}}.',
      introUnnamed: 'This is your statement as of {{date}}.',
      balance: 'Balance: {{amount}}',
      credit: 'Credit in your favour: {{amount}}',
      creditLimit: 'Credit limit: {{amount}}',
      available: 'Credit available: {{amount}}',
      overdue: 'Overdue: {{amount}}',
      agingHeading: 'Age of the balance',
      aging: '{{bucket}}: {{amount}}',
      movementsHeading: 'Movements',
      movement: '{{date}} · {{kind}}{{order}} — {{amount}}',
      order: ' · order {{number}}',
      empty: 'No movements yet.',
      closed: 'You have no credit account open yet.',
      closing:
        'If anything does not match your records, reply to your supplier.',
    },
    reminder: {
      subject: 'Payment reminder from {{vendor}}',
      subjectUnnamed: 'Payment reminder',
      greeting: 'Hello, {{name}}:',
      intro:
        'Your account with {{vendor}} has {{amount}} overdue as of {{date}}.',
      introUnnamed: 'Your account has {{amount}} overdue as of {{date}}.',
      balance: 'Total balance: {{amount}}',
      interest: 'The overdue balance earns interest of {{rate}} a month.',
      closing:
        'If you have already paid, ignore this message. If anything does not match, reply to your supplier.',
    },
    tender: {
      card: 'Card',
      cod: 'Cash on delivery',
      cash: 'Cash',
      link: 'Payment link',
      account: 'On account',
    },
  },
  auth: {
    nav: {
      roles: 'Roles',
      team: 'Team',
      organization: 'My organization',
      organizations: 'Organizations',
      identity: 'Identity',
      users: 'Users',
      accountSection: 'Account',
      reports: 'Reports',
      modules: 'Modules',
      operations: 'Operations',
      crossings: 'Platform accesses',
    },
    crossing: {
      title: 'Enter this shop',
      hint: 'Who entered, when and why is recorded, and the shop sees it in its Platform accesses.',
      minutes: 'Minutes',
      write: 'Can write (may change its records)',
      actingRead:
        'You are viewing {{organization}} read-only until {{endsAt}}.',
      actingWrite:
        'You are acting as {{organization}}, able to write, until {{endsAt}}.',
      leave: 'Leave the shop',
    },
    roles: {
      loading: 'Loading the shop’s modules…',
      unreadable: 'The shop’s modules could not be read.',
      pickerHint:
        'Tick what someone holding this role may do. Only your shop’s modules appear, and you cannot give what you do not hold.',
      granted: 'What it allows',
      grantsNothing: 'This role allows nothing yet. Use “Set permissions”.',
      everything: 'The whole module',
      actions: {
        read: 'View',
        write: 'Create and edit',
        delete: 'Delete',
      },
    },
    team: {
      roles: 'Roles',
      rolesLoading: 'Loading the roles…',
      rolesUnreadable: 'The shop’s roles could not be read.',
      noRoles: 'The shop has no roles yet. Create them under Roles.',
      assignHint:
        'Tick the roles this person will hold. What they allow reaches their session within a minute.',
      invite: 'Invite staff',
      inviteTitle: 'Invite a member of staff',
      inviteHint:
        'We will email them an invitation. They can sign in to your shop with the roles you tick.',
      staffName: 'Name',
      shopUnreadable: 'Your shop could not be read. Reload the page.',
      inviteSubmit: 'Send invitation',
    },
    shops: {
      onboard: 'Open a shop',
      onboardTitle: 'Open a shop',
      onboardHint:
        'The shop starts active, with the modules you choose, and its first admin is mailed an invitation. It appears on the storefront once its admin states its fiscal details.',
      name: 'Shop name',
      slug: 'Identifier',
      modules: 'Modules',
      adminName: 'Admin’s name',
      onboardSubmit: 'Open shop',
      cancel: 'Cancel',
      modulesLoading: 'Reading the shop’s modules…',
      modulesUnreadable:
        'The shop’s modules could not be read, so none can be changed now. Close this and try again.',
      entitlementsHint:
        'The shop’s people are signed out, and their next session carries the modules chosen here.',
      suspendHint:
        'The shop stops selling: its products leave the storefront, its checkouts are refused and its people cannot sign in.',
      inviteHint:
        'Another admin, or the same one again: inviting the same address re-sends the invitation.',
      readiness: 'Ready to sell',
      fiscalIdentity: 'Fiscal details',
      agreement: 'Commission agreement',
      done: '{{label}}: done',
      pending: '{{label}}: pending',
    },
    modules: {
      overline: 'Organization',
      title: 'Modules',
      subtitle:
        'What your organization is subscribed to, and whether each part is working right now.',
      failed:
        'Your organization’s modules could not be read. Try again in a moment.',
      names: {
        'product-configuration-management': 'Catalog',
        'stock-management': 'Stock',
        'order-management': 'Orders',
        'sales-management': 'Sales and customers',
        'shipping-order-management': 'Shipping',
        'settlement-management': 'Settlements',
      },
      status: {
        ready: 'Working',
        unreachable: 'Not answering',
        'not-provisioned': 'Not subscribed',
      },
    },
    organization: {
      overline: 'Organization',
      title: 'Fiscal details',
      subtitle:
        'The tax ID, legal name, regime and establishment every order you sell is documented under.',
      failed: 'Your organization’s fiscal details could not be read.',
      saved: 'Fiscal details saved. New orders use them from now on.',
      paymentLink: {
        title: 'Payment links',
        hint: 'Buyers can choose to pay by a link you send them. You confirm each payment yourself; an unpaid order is cancelled when its window ends.',
        accepts: 'Take payment by a link I send',
        failed: 'Whether you take payment links could not be read.',
        saved: 'Saved. New checkouts follow it from now on.',
      },
      whatsapp: {
        title: 'WhatsApp',
        hint: 'The WhatsApp number your buyers may write to: eight Guatemalan digits, such as 5555 0100. Every receipt with your orders on it offers a chat with you. Leave it empty to offer none.',
        failed: 'Your WhatsApp number could not be read.',
        saved: 'Saved. Receipts offer the chat from now on.',
      },
    },
    account: {
      overline: 'Account',
      title: 'My account',
      subtitle: 'Who you are here, and what your account can do.',
      menu: 'Account',
      identifiers: 'Identifiers',
      noIdentifiers: 'No identifiers on record.',
      name: 'Name',
      email: 'Email',
      organization: 'Shop',
      roles: 'Roles',
      none: 'None',
      failed: 'We could not load your account.',
    },
    sessions: {
      overline: 'Security',
      title: 'Active sessions',
      subtitle: 'Where you are signed in. End anything you do not recognise.',
      current: 'This device',
      unknownDevice: 'Unknown device',
      startedAt: 'Started',
      expiresAt: 'Expires',
      lastIp: 'IP',
      actionsFor: 'Actions for the session on {{device}}',
      othersCount_one: '(1 session)',
      othersCount_other: '({{count}} sessions)',
      empty: 'No other active sessions.',
      failed: 'We could not load your sessions.',
      loading: 'Loading sessions…',
    },
    organizations: {
      switchTitle: 'Switch organization',
      trigger: 'Organization: {{name}}',
      current: 'Current',
      switching: 'Switching…',
      close: 'Close',
      loading: 'Loading organizations…',
      failed: 'We could not load your organizations.',
      none: 'Your account does not belong to any organization.',
      unnamed: 'Unnamed organization',
      grantTitle: 'Who can grant me access?',
      grantMember:
        'Permissions are granted by the administrators of {{organization}}. Ask one of them for the access you need.',
      grantOperator:
        'Your account does not belong to any organization: permissions are granted by a platform operator.',
    },
    security: {
      overline: 'Security',
      title: 'Password and access',
      subtitle:
        'Your password, your second factor and your linked accounts live in r10c Identity.',
      explain:
        'r10c does not store your password. Manage it, along with two-step verification and social sign-in, at the identity provider.',
      manage: 'Manage at r10c Identity',
    },
    fields: {
      email: 'Email',
    },
    users: {
      title: 'Users',
      newTitle: 'New user',
      fallbackName: 'User',
      sessionsTitle: 'This user’s sessions',
      sessionsEmpty: 'This user has no active sessions.',
      sessionsFailed: 'We could not load this user’s sessions.',
    },
  },
  storefront: {
    characteristics: {
      heading: 'Characteristics',
      yes: 'Yes',
      no: 'No',
    },
    missing: {
      heading: 'We could not find that page',
      body: 'The product or category you are looking for does not exist, or is no longer available.',
      home: 'Back to the home page',
      search: 'Search the store',
    },
    nav: {
      account: 'My account',
      skipToContent: 'Skip to content',
      catalog: 'Catalog',
    },
    breadcrumbs: {
      label: 'Breadcrumb',
      home: 'Home',
    },
    home: {
      overline: 'Storefront',
      heading: 'r10c Marketplace',
      promise: 'Products from many sellers, in one store',
      claims: {
        label: 'Why shop here',
        multiVendor: 'Buy from several sellers in a single order.',
        cancel:
          'You can cancel from your receipt until your order has shipped.',
      },
      categories: 'Categories',
      newest: 'New in',
      featured: 'Featured',
    },
    sampleStore: {
      note: 'Sample store · prices are illustrative, not a quote.',
    },
    seller: {
      overline: 'Store',
      empty: 'This seller has no products published yet.',
      share: 'Share on WhatsApp',
      shareText: 'Take a look at {{seller}}’s store: {{url}}',
      chat: 'Message the seller',
      chatText: 'Hi {{seller}}, I saw your store and have a question.',
      description: 'Shop the products of {{seller}}.',
    },
    category: {
      overline: 'Category',
      empty: 'Nothing in this category yet.',
      children: 'Subcategories',
    },
    // What a price buys, beside the price, when it is not one piece: a metre,
    // or a hundred screws (ADR 0082 §5).
    price: {
      per: 'per {{symbol}}',
      perQuantity: 'per {{quantity}} {{symbol}}',
      // A quantity with its unit: "3.5 m", "2 pcs".
      quantity: '{{quantity}} {{symbol}}',
      // How something not sold one at a time is sold.
      sold: 'From {{minimum}}, in steps of {{step}}',
      // What one presentation holds of its base (ADR 0082 §7): "Holds 100 m".
      contains: 'Holds {{quantity}}',
      // A price that steps down by quantity (ADR 0082 §8): the table on the
      // product page, and the note on a line that reached one.
      tiers: {
        heading: 'Volume prices',
        caption: 'The whole line is charged the price its quantity reaches.',
        quantity: 'Quantity',
        price: 'Price',
        from: 'From {{quantity}}',
        base: 'Less than {{quantity}}',
      },
      tierApplied: 'Volume price from {{quantity}}',
    },
    product: {
      variant: {
        label: 'Variants',
        unavailable: '{{value}}, sold out',
        axis: {
          color: 'Colour',
          size: 'Size',
          finish: 'Finish',
          capacity: 'Capacity',
        },
      },
      buy: 'Buy',
      together: {
        heading: 'Bought together',
        addAll: 'Add all {{count}} to the cart',
      },
      kit: {
        chip: 'Kit',
        heading: 'Included in this kit',
        item: '{{quantity}} × {{name}}',
      },
      variantCount: '{{count}} versions',
      soldBy: 'Sold by {{seller}}',
      rating: {
        short_one: '★ {{average}} ({{count}} rating)',
        short_other: '★ {{average}} ({{count}} ratings)',
        spoken_one: '{{average}} out of 5 stars, {{count}} rating',
        spoken_other: '{{average}} out of 5 stars, {{count}} ratings',
      },
      delivery: {
        ships: 'Shipped by the seller',
        cod: 'Cash on delivery available',
        doesNotShip:
          'This seller does not ship, so this product cannot be bought online.',
        atTheDoor: 'What happens at the door',
        refuse:
          'You can refuse the parcel at the door; if you paid by card, you are refunded.',
        noReturns: 'There are no returns after delivery.',
      },
      details: 'Details',
      seller: 'Seller',
      addToCart: 'Add to cart',
      add: 'Add',
      addNamed: 'Add {{name}} to cart',
      brand: 'Brand',
      category: 'Category',
      reference: 'Reference',
      // The phones a product declares it fits (ADR 0082 §10, #788).
      fits: 'Fits',
      fitsEveryPhone: 'Any phone',
      related: 'You might also like',
      available: 'Available',
      unavailable: 'Out of stock',
      gallery: 'Product images',
      galleryPrevious: 'Previous image',
      galleryNext: 'Next image',
      galleryPosition: '{{index}} of {{total}}',
    },
    catalog: {
      unavailable:
        'We could not load the catalog just now. It is not that nothing is for sale: try again in a moment.',
      retry: 'Try again',
    },
    listing: {
      // i18next picks the form from `count` by the locale's plural rules.
      results_one: '{{count}} product',
      results_other: '{{count}} products',
      empty: 'No product matches these filters.',
      filters: 'Filter',
      filtersSummary_zero: 'Filter',
      filtersSummary_one: 'Filter (1)',
      filtersSummary_other: 'Filter ({{count}})',
      sort: 'Sort',
      sorts: {
        relevance: 'Most relevant',
        priceAsc: 'Price: low to high',
        priceDesc: 'Price: high to low',
        newest: 'Newest',
        name: 'Name',
      },
      facets: {
        category: 'Category',
        brand: 'Brand',
        seller: 'Seller',
        price: 'Price',
        available: 'In stock only',
        min: 'From',
        max: 'To',
        apply: 'Apply',
      },
      myPhone: {
        label: 'My phone',
        choose: 'Choose your model',
        apply: 'Show what fits',
        showing: 'Showing what fits your {{model}}.',
        forget: 'Clear',
      },
    },
    search: {
      heading: 'Search',
      label: 'Search products',
      placeholder: 'A15 case, THHN cable, sole…',
      submit: 'Search',
      resultsFor: 'Results for “{{term}}”',
      empty: 'Nothing matched “{{term}}”.',
    },
    cart: {
      view: 'View cart',
      // Not `count_one`/`count_other`: the number is only known in the browser,
      // so the server translates around a mark, and `count` would pick a form.
      itemsOne: '{{items}} item',
      itemsOther: '{{items}} items',
      heading: 'Cart',
      empty: 'Your cart is empty.',
      remove: 'Remove',
      removeNamed: 'Remove {{name}} from the cart',
      added: '{{name}} was added to the cart.',
      addedMany: '{{count}} products were added to the cart.',
      complete: 'Complete your order',
      removed: '{{name}} was removed from the cart.',
      undo: 'Undo',
      quantity: 'Quantity',
      quantityOf: 'Quantity of {{name}}',
      // A quantity refused, never rounded (ADR 0082 §3): the reason is the
      // `errors` catalog's.
      refused: '{{name}} was not changed in the cart.',
      blocked: 'Change the quantities marked to review the order.',
      update: 'Update',
      total: 'Total',
      keepShopping: 'Keep shopping',
      review: 'Review order',
    },
    // My account (ADR 0093 §5): the signed-in buyer's orders and their
    // accounts with sellers.
    account: {
      heading: 'My account',
      signedOut:
        'Sign in to see your orders and buy on account from the sellers who invited you.',
      signIn: 'Sign in or create an account',
      signOut: 'Sign out',
      orders: {
        heading: 'Your orders',
        empty: 'You have not ordered anything with this account yet.',
        failed: 'Your orders could not be read. Try again in a moment.',
        number: 'Order {{number}}',
        open: 'View receipt',
        openLabel: 'View receipt for order {{number}}',
        closed:
          'That receipt can no longer be opened: its time to be read has passed.',
        openFailed: 'The receipt could not be opened. Try again in a moment.',
      },
      credit: {
        heading: 'Your accounts with sellers',
        empty:
          'You have no account with any seller yet. When one invites you, the link arrives by email.',
        balance: 'Balance',
        available: 'Available',
        statement: 'See your statement with {{seller}}',
        linked: 'Done: you can now buy on account from this seller.',
        unlinked:
          'You no longer buy on account from this seller. What you owe them is still owed.',
      },
      statement: {
        heading: 'Statement with {{seller}}',
        creditLimit: 'Credit limit',
        overdue: 'Overdue',
        termDays: 'Payment terms: {{days}} days',
        movements: 'Movements',
        empty: 'No movements yet.',
        failed: 'Your statement could not be read.',
        unlink: 'Stop buying on account here',
        unlinkHint:
          'What you owe is still owed; you only stop buying on account online from this seller.',
        back: 'Back to My account',
      },
      link: {
        heading: 'Accept the invitation',
        intro:
          'A seller invited you to buy on account, at your own customer prices, with your account.',
        signInFirst: 'Sign in or create your account to accept it.',
        accept: 'Accept invitation',
        failed:
          'The invitation is no longer valid, or another account used it. Ask the seller for a new one.',
        missing: 'This link is incomplete. Open it again from the email.',
      },
    },
    review: {
      changed:
        'Something changed since you reviewed this order: a price, or an item that is no longer on sale. Check it again before placing it.',
      unavailable:
        'Some items in your cart are no longer on sale and are not part of this order.',
      heading: 'Review your order',
      intro:
        "Check each seller's items and how you pay them. Nothing is ordered or charged until you place the order.",
      subtotal: 'Subtotal',
      // How the buyer pays each seller (ADR 0076 §7): nothing chosen in
      // advance, and stated as a fact when the seller takes one tender.
      payment: {
        legend: 'How you pay {{seller}}',
        card: 'Card',
        cod: 'Cash on delivery',
        codHint: 'You pay in cash when the parcel arrives.',
        simulated:
          'Simulated payment: no card details are asked for and nothing is charged.',
        onlyCard:
          'You pay by card. Simulated payment: no card details are asked for and nothing is charged.',
        onlyCod: 'You pay in cash when the parcel arrives.',
        link: 'Payment link',
        linkHint:
          'The seller sends you a payment link. Your order waits for 48 hours until they confirm your payment.',
        account: 'On account',
        accountHint:
          'Charged to your account with this seller, at your own customer price where it is lower. You pay them on your terms with them.',
        accountAvailable: 'Credit available with this seller',
        required: 'Choose how you pay this seller.',
      },
      edit: 'Edit cart',
      place: 'Place order',
      tax: {
        legend: 'Invoicing',
        intro:
          'If you need an invoice under your tax ID, choose it here. Otherwise it is issued to consumidor final.',
        idTypes: {
          cf: 'Consumidor final (CF)',
          nit: 'NIT',
          cui: 'CUI (DPI)',
        },
        hints: {
          taxId:
            'No dashes needed. A NIT ends in its check digit, which may be K.',
        },
      },
      delivery: {
        legend: 'Delivery and contact',
        intro:
          'We use this to deliver your order and tell you how it is going. Only the sellers who ship it see it, and we delete it once it is no longer needed.',
        optional: '(optional)',
        chooseMunicipio: 'Choose your municipio',
        fields: {
          name: 'Name of who receives it',
          phone: 'Phone',
          email: 'Email',
          municipio: 'Municipio',
          zona: 'Zona',
          addressLine: 'Address',
          reference: 'Landmark',
          taxIdType: 'Invoice to',
          taxId: 'NIT or CUI',
          taxName: 'Name on the invoice',
        },
        hints: {
          phone: 'Eight digits. The courier calls you on this number.',
          email: 'We send your receipt and how to get back to your order.',
          reference: 'For example: across from the park, black gate.',
        },
      },
    },
    checkout: {
      empty: 'Nothing here is still on sale.',
      failed: 'Checkout could not be started. Please try again.',
      quantity:
        'A quantity in your cart is no longer sold that way. Change it to continue.',
      doesNotShip:
        '{{seller}} does not ship, so it cannot be bought from in the store. Remove its products from the cart to continue.',
      thisSeller: 'One of the sellers',
      // A tender per seller (ADR 0070). Cash on delivery is offered only where
      // the seller ships it.
      method: {
        card: 'Card',
        cod: 'Cash on delivery',
        link: 'Payment link',
        account: 'On account',
      },
    },
    order: {
      ivaIncluded: 'VAT included:',
      fiscal: {
        pending: 'Electronic invoice being certified.',
        certified:
          'Electronic invoice {{type}} series {{series}} number {{number}}. Authorization {{authorization}}.',
        voided:
          'Electronic invoice {{type}} series {{series}} number {{number}}, voided. Authorization {{authorization}}.',
      },
      billedTo: 'Billed to: {{name}} · {{idType}} {{taxId}}',
      billedToCf: 'Billed to: Final consumer (CF)',
      // The status page's `<title>`, whatever state it shows (#789).
      title: 'Your order',
      statusHeading: 'Placing your order',
      pending: 'We are confirming your order with each seller.',
      failed:
        'Your order could not be placed, and nothing was charged. Your cart is still here.',
      retry: 'Try again',
      checkNow: 'See if it is ready',
      checkNowHint:
        'Your browser does not update this page on its own. Use the button to see whether your order is placed.',
      heading: 'Thank you for your purchase',
      placed: 'Your order is placed, and the vendor has been notified.',
      reference: 'Order number',
      vendorNumber: 'Order {{number}}',
      receiptUntil: 'You can come back to this receipt until {{date}}.',
      // A payment-link order (ADR 0081): it waits for the seller to confirm
      // the payment, and the buyer pays by the link the seller sets.
      payment: {
        awaiting: 'Waiting for payment',
        until: 'The seller holds this order for you until {{time}}.',
        noLink:
          'The seller will send you a payment link. It will also appear here.',
        pay: 'Pay with {{provider}}',
        unlisted:
          'This link is the seller’s own, and opens {{host}}. Pay only if you recognise it.',
        expired:
          'This order expired before the seller confirmed a payment. If you paid, ask the seller for your money back.',
        // The receipt a buyer attaches (ADR 0081 §6).
        evidence: {
          title: 'Payment receipt',
          hint: 'Upload the screenshot or PDF your bank or the link provider gave you: a photo (JPEG, PNG or WebP) or a PDF of up to 5 MB.',
          file: 'Receipt file',
          submit: 'Attach receipt',
          attachedOne: 'Receipt {{n}} ({{kind}})',
          view: 'View',
          image: 'image',
          pdf: 'PDF',
          attached:
            'You attached the receipt. The seller will check it and confirm your payment.',
          failed: 'We could not attach the receipt. Try again.',
        },
      },
      delivery: {
        heading: 'Delivery',
        phone: 'Phone: •••• {{ending}}',
        zona: 'Zone {{zona}}',
      },
      units: 'Qty {{quantity}}',
      total: 'Total',
      unavailable:
        'We could not load your order just now. Your purchase is recorded under the number above; try again in a moment.',
      keepShopping: 'Keep shopping',
      expiredHeading: 'There is no order to show',
      expired:
        'The receipt for your last purchase is no longer available in this browser. If you have just bought something, check your confirmation email.',
      // The window is named rather than left for the button to stop working on
      // its own: the receipt carries the moment the server stamped, and the
      // button goes when that moment passes, while the receipt stays readable
      // until its own `receiptEndsAt` (ADR 0076 §6).
      cancel: 'Cancel order',
      cancelTitle: 'Cancel the order from {{seller}}?',
      cancelMessage:
        'This order will be cancelled and its total refunded to you. Orders from other sellers in this purchase do not change.',
      cancelConfirm: 'Cancel order and refund',
      cancelKeep: 'Keep the order',
      refunded: 'Refunded:',
      returned: 'Returned:',
      // A seller's adjustment before payment (ADR 0092).
      adjustment: {
        status: {
          proposed: 'The seller adjusted your order',
          accepted: 'Applying the adjustment',
          applied: 'Adjustment applied',
          rejected: 'Adjustment rejected',
          failed: 'The adjustment was not applied',
        },
        intro:
          'The seller measured your order and the quantity changed. The unit price is the same; accept the adjustment to pay the new total, or reject it and your order stays as you placed it.',
        line: '{{name}}: {{from}} → {{to}}',
        total: 'New total:',
        accept: 'Accept adjustment',
        reject: 'Reject adjustment',
        asPlaced: 'Your order stays as you placed it.',
        done: {
          accepted: 'You accepted the adjustment. We apply it in a moment.',
          rejected:
            'You rejected the adjustment: your order stays as you placed it.',
        },
        failed: 'We could not record your answer. Try again.',
      },
      // How the buyer rates what they received (ADR 0094).
      rating: {
        open: 'Rate the products',
        intro:
          'Choose one to five stars for each product. If you rated it before, your new rating replaces the earlier one.',
        stars: '{{stars}} out of 5 stars',
        submit: 'Send rating',
        done: 'Thank you, we recorded your rating.',
        empty: 'Choose at least one rating before sending.',
        failed: 'We could not record your rating. Try again.',
      },
      // What the buyer asks to return, and what the seller decided (ADR 0090).
      returnRequest: {
        open: 'Ask for a return',
        intro:
          'Say how much of each product you want to return. The seller reviews your request and lets you know by email.',
        left: 'You can return up to {{quantity}}.',
        reason: 'Reason',
        reasons: {
          damaged: 'Arrived damaged',
          'wrong-item': 'Not what I ordered',
          'not-needed': 'No longer needed',
          other: 'Another reason',
        },
        note: 'A note for the seller (optional)',
        submit: 'Send request',
        withdraw: 'Withdraw request',
        status: {
          requested: 'Return requested',
          accepted: 'Return accepted',
          declined: 'Return not accepted',
          withdrawn: 'Request withdrawn',
          lapsed: 'Return did not go ahead',
        },
        mode: {
          counter:
            'Take the products to the store; we refund you once they receive them.',
          pickup:
            'A courier will collect them at your delivery address; we refund you once they reach the store.',
        },
        declineReason: 'Reason: {{reason}}',
        done: {
          requested: 'We sent your request to the seller.',
          withdrawn: 'You withdrew your return request.',
        },
        failed: 'We could not send your request. Please try again.',
      },
      cancelledTag: 'Cancelled',
      whatsapp: {
        label: 'Message the seller on WhatsApp',
        text: {
          placed: 'Hi, I am writing about my order {{number}}.',
          awaitingPayment:
            'Hi, I am writing about paying for my order {{number}}.',
          dispatched:
            'Hi, I am writing about the shipment of my order {{number}}.',
          delivered:
            'Hi, I received my order {{number}} and I am writing about it.',
        },
      },
      tracker: {
        heading: 'Tracking',
        placed: 'Order received',
        payment: {
          card: 'Card payment',
          link: 'Payment by link',
          account: 'Charged to your account with the seller',
        },
        dispatched: 'Dispatched',
        delivered: 'Delivered',
        state: {
          done: 'done',
          current: 'in progress',
          todo: 'pending',
        },
        codNote: 'You pay when it arrives.',
        guide: '{{courier}}, tracking number {{number}}',
        follow: 'Track the parcel',
      },
      cancelledAll: 'Every order in this purchase was cancelled.',
      cancelWindow: 'You can cancel this order until {{time}}.',
      cancelledHeading: 'Order cancelled',
      cancelled:
        'We have cancelled your order and the refund is on its way. It can take a few days to appear on your statement.',
      cancelling: 'Cancelling this order…',
      cancelPaymentPending:
        'Your payment is still being confirmed, so the order cannot be cancelled yet. Try again in a moment.',
      cancelFailed:
        'The order could not be cancelled. The window may have closed, or it may already be on its way.',
      findLink: 'Find my order',
      movedHeading: 'This order was opened on another device',
      moved:
        'Someone opened this order with the link from your email, so this browser can no longer show it. If that was you, carry on there; if not, ask for a new link.',
      find: {
        heading: 'Find my order',
        intro:
          'Enter your order number (the purchase’s or a seller’s) and the email you bought with. If they match, we will email you a link to open it.',
        number: 'Order number',
        email: 'Email',
        submit: 'Email me a link',
        sent: 'If the details match an order, we sent a link to that email. It may take a few minutes.',
      },
      access: {
        heading: 'Open your order',
        intro:
          'This link opens your order in this browser. It works once, and the browser you opened it in before will stop showing it.',
        open: 'Open my order',
        failed:
          'This link was already used or has expired. You can ask for a new one with your order number and your email.',
        missing:
          'This link is incomplete. You can ask for a new one with your order number and your email.',
      },
    },
    footer: {
      note: 'Demo catalog. No order is real.',
      findOrder: 'Find my order',
    },
  },
  /**
   * The stock surface — the first Operaciones screens in the back office.
   *
   * The *tier* name ("Operaciones") comes from `nav.screenType.operation`; this
   * names the group inside it.
   */
  stock: {
    nav: {
      stock: 'Stock',
      items: 'Stock on hand',
      movements: 'Movement ledger',
      reservations: 'Reservations',
    },
    item: {
      outOfStock: 'Nothing available to sell',
    },
    home: {
      outOfStock: 'Out of stock',
    },
  },
  order: {
    nav: {
      orders: 'Orders',
      received: 'Received orders',
      returnRequests: 'Return requests',
    },
    // The returns of a fulfilled order (ADR 0089).
    returns: {
      title: 'Returns',
      none: 'This order has no returns.',
      failed: 'The returns could not be loaded.',
      retry: 'Retry',
      creditNote: 'Credit note {{authorization}}',
    },
    // What a buyer asked for from their receipt (ADR 0090).
    returnRequest: {
      modeHint: {
        counter:
          'Accept once the buyer brings the products in: the money goes back when you accept.',
        pickup:
          'A courier is sent to the delivery address; the money goes back once the products reach the store.',
      },
    },
    adjustmentForm: {
      intro:
        'Enter what each line measured. The buyer accepts the adjustment on their receipt before paying; the unit price does not change.',
      ordered: 'Ordered: {{quantity}}',
      nothingMeasured:
        'This order has no line measured in store: a presentation or a kit is not adjusted.',
    },
    returnForm: {
      nothingLeft: 'Everything on this order was already returned.',
      left: 'Up to {{quantity}} can be returned',
    },
    home: {
      latest: 'Latest orders',
      none: 'No orders yet.',
    },
    list: {
      itemsMore_one: '{{name}} and 1 more',
      itemsMore_other: '{{name}} and {{count}} more',
    },
    // A payment-link order's region (ADR 0081): the seller sets the link the
    // buyer pays by, and confirms the payment with its authorization number.
    payment: {
      heading: 'Payment link',
      due: 'Waiting for payment until {{time}}. After that the order is cancelled and its stock goes back on sale.',
      linkSet: 'Link set ({{provider}}): {{url}}',
      confirmed: 'Paid. Authorization {{reference}}, confirmed {{time}}.',
      provider: 'Link provider',
      providerOther: 'Another provider',
      providerName: 'Provider name (optional)',
      url: 'Payment link (https)',
      setLink: 'Set payment link',
      reference: 'Authorization number',
      confirm: 'Confirm payment',
      // The payment receipts attached (ADR 0081 §6).
      evidence: 'Payment receipts',
      evidenceOne: 'Receipt {{n}}, attached by {{by}} on {{time}}',
      attachedBy: { buyer: 'the buyer', vendor: 'your team' },
      evidenceFile: 'Receipt you were sent (photo or PDF, up to 5 MB)',
      attachEvidence: 'Attach receipt',
    },
  },
  fulfilment: {
    nav: {
      title: 'Dispatch',
      shipments: 'Shipments',
    },
    home: {
      awaitingDispatch: 'Shipments to dispatch',
    },
    list: {
      line: '{{quantity}} × {{name}}',
    },
    whatsapp: {
      heading: 'Buyer',
      label: 'Message the buyer on WhatsApp',
      text: {
        preparing: 'Hi, about your order {{number}}: we are preparing it.',
        about: 'Hi, I am writing about your order {{number}}.',
        dispatched:
          'Hi, your order {{number}} is on its way. Your tracking number is {{tracking}}.',
        delivered: 'Hi, did your order {{number}} arrive well?',
        pickup:
          'Hi, about the return of your order {{number}}: a courier will come to collect it.',
        pickedUp:
          'Hi, the courier has collected the return of your order {{number}}.',
        received:
          'Hi, we received the return of your order {{number}}; your refund is on its way.',
      },
    },
    guide: {
      heading: 'Tracking',
      missing:
        'This shipment has no tracking number yet. Record it before dispatching: the buyer follows the parcel by it.',
      recorded: '{{courier}}, tracking number {{number}}',
      follow: 'Track the parcel',
      courier: 'Courier',
      courierOther: 'Another courier',
      courierName: 'Courier name',
      trackingUrl: 'Tracking link (optional)',
      number: 'Tracking number',
      record: 'Record tracking number',
    },
  },
  settlement: {
    disbursement: {
      hint: 'Record the transfer that paid this amount:',
    },
    nav: {
      settlement: 'Settlement',
      agreements: 'Agreements',
      agreements_vendor: 'My agreement',
      entries: 'Commission entries',
      entries_vendor: 'My commissions',
      runs: 'Settlement runs',
      payouts: 'Vendor payouts',
      payouts_vendor: 'My payouts',
    },
    home: {
      balance: 'Your next payout',
    },
    agreement: {
      channelRatesHint:
        'Leave blank to charge the default commission on that channel. A 0 means nothing is charged.',
      channelRateDefault: 'Default',
      noChannelRates: 'No per-channel rates',
      // The list a vendor reads: rates as percentages, never in basis
      // points, which are the operator form's unit (#785).
      rate: 'Commission',
      channelRates: 'Commission by channel',
      percent: '{{value}}%',
      channelRate: '{{channel}}: {{value}}%',
    },
  },
  sales: {
    nav: {
      sales: 'Sales',
      channels: 'Sales channels',
      customers: 'Customers',
      guided: 'Sales',
      counterSale: 'Sell at the counter',
      customerImports: 'Customer imports',
      customerImport: 'Import customers',
      customerPriceImport: 'Import customer prices',
    },
    customerImport: {
      steps: {
        file: 'File',
        preview: 'Review',
      },
      file: {
        prompt:
          'Choose a CSV or Excel sheet with one customer per row. The first row holds the template’s headers. If a customer already owes you, write the balance and the date it started.',
        label: 'Customer sheet',
        template: 'Download the template',
        reading: 'Reading the sheet…',
        read: '{{file}}: {{ready}} rows ready, {{rejected}} with problems.',
        unreadable:
          'This file could not be read. Save it as CSV or as Excel (.xlsx).',
        required:
          'Choose a sheet with at least one customer that can be imported.',
      },
      preview: {
        prompt: 'Review what will be imported before confirming.',
        ready: 'Rows to import: {{count}}',
        identified:
          'Rows with a NIT or CUI: {{count}}. A row with the NIT of a customer you have updates their name, phone, email and limit; with a new one, it creates the customer.',
        owing:
          'Rows with an opening balance: {{count}}. The balance is loaded as the account’s first movement, with its date, and counts towards its age.',
        rejected: 'Rows that will not be imported: {{count}}',
        row: 'Row',
        column: 'Column',
        reason: 'Reason',
        failed: 'The import did not complete.',
      },
    },
    customerPriceImport: {
      steps: {
        file: 'File',
        preview: 'Review',
      },
      file: {
        prompt:
          'Choose a CSV or Excel sheet with one price per row: the customer’s NIT or CUI, the product’s SKU and its price. Leave the price empty to take that product off their list.',
        label: 'Price sheet',
        template: 'Download the template',
        reading: 'Reading the sheet…',
        read: '{{file}}: {{ready}} rows ready, {{rejected}} with problems.',
        unreadable:
          'This file could not be read. Save it as CSV or as Excel (.xlsx).',
        required:
          'Choose a sheet with at least one price that can be imported.',
      },
      preview: {
        prompt:
          'Review what will be imported before confirming. Each row’s customer and product are looked up on import.',
        ready: 'Rows to import: {{count}}',
        setting: 'Rows that set a price: {{count}}',
        removing:
          'Rows without a price: {{count}}. Each takes that product off the customer’s list, who pays the list price again.',
        rejected: 'Rows that will not be imported: {{count}}',
        row: 'Row',
        column: 'Column',
        reason: 'Reason',
        failed: 'The import did not complete.',
      },
    },
    customer: {
      noCurrency:
        'There is no currency to keep this account in yet: publish a product first.',
      prices: {
        hint: 'This customer’s price for each product. Where the volume price comes out cheaper, they pay that.',
        none: 'This customer pays list prices.',
        row: 'Price {{position}}',
        pick: 'Pick a product',
        listPrice: 'List price:',
        add: 'Add price',
        remove: 'Remove price {{position}}',
        download: 'Download their prices',
      },
      creditLimit: {
        hint: 'The most this customer may owe. A limit below their balance sells them nothing more on account.',
      },
      payment: {
        owed: 'Owes:',
      },
      statement: {
        title: 'Statement',
        loading: 'Loading the statement…',
        failed: 'The statement could not be loaded.',
        retry: 'Retry',
        closed:
          'This customer has no account yet. Set their credit limit to open one.',
        available: 'Available credit',
        credit: 'Credit in their favour',
        overdue: 'Overdue',
        aging: 'Age of the balance',
        buckets: {
          current: 'Up to 30 days',
          days31to60: '31 to 60 days',
          days61to90: '61 to 90 days',
          over90: 'Over 90 days',
        },
        movements: 'Movements',
        empty: 'No movements yet.',
        print: 'Print or save as PDF',
        printAction: 'Print',
        skipToStatement: 'Skip to the statement',
        asOf: 'As of {{date}}',
      },
      buyerInvite: {
        to: 'The invitation to buy on account at the store will be sent to {{email}}.',
        noEmail:
          'This customer has no email. Add one to their record to invite them to the store.',
      },
      statementMail: {
        to: 'The statement will be mailed to {{email}}.',
        noEmail:
          'This customer has no email. Add one to their record to mail them their statement.',
      },
    },
    counterSale: {
      search: 'Search or scan a product',
      title: 'Counter sale',
      steps: {
        channel: 'Channel',
        lines: 'Products',
        payment: 'Payment',
        summary: 'Summary',
      },
      channelHint: 'Pick the channel this sale goes through.',
      linesHint: 'Add the published products you are selling.',
      addLine: 'Add product',
      removeLine: 'Remove',
      removeLineNamed: 'Remove {{name}}',
      tender: {
        cash: 'Cash',
        card: 'Card',
        account: 'On account',
      },
      quantity: 'Quantity',
      offering: 'Product',
      total: 'Total',
      paymentMethod: 'Payment method',
      customer: 'Customer',
      customerSearch: 'Search customers',
      noCustomer: 'No customer',
      available: 'Available credit',
      tax: {
        idType: 'Bill to',
        idTypes: { cf: 'Final consumer (CF)', nit: 'NIT', cui: 'CUI' },
        taxId: 'NIT or CUI number',
        name: 'Name on the invoice',
        billedTo: 'Billed to',
      },
      charge: 'Charge',
      sold: 'Sale recorded',
      orderNumber: 'Order {{number}}',
      openOrder: 'Open the order',
      toCollect: 'To collect',
      soldDetail: 'The stock is already drawn down and the order is written.',
      newSale: 'New sale',
      emptyLines: 'Add at least one product to charge for.',
      suggested: 'Suggested with {{name}}',
      addSuggested: 'Add {{name}}',
    },
  },
  marketplaceAdmin: {
    nav: {
      moderation: 'Moderation',
      platform: 'Platform',
      catalog: 'Catalog',
      products: 'Products',
      brands: 'Brands',
      deviceModels: 'Phone models',
      dictionaryTerms: 'Dictionary terms',
      categories: 'Categories',
      offerings: 'Product offerings',
      offeringPrices: 'Offering prices',
      catalogImports: 'Catalog imports',
      guided: 'Catalog',
    },
    /**
     * An offering's page gathers what used to be three screens (#564): each
     * region reads and writes through its own service.
     */
    offering: {
      // Beside the price on the offering list, when it is not for one unit:
      // the unit column says which (ADR 0082 §5).
      pricePer: 'per {{quantity}}',
      saleUnit: {
        resets:
          'The step and the minimum go back to one whole unit of the new unit. Once the offering is published, its unit no longer changes.',
      },
      variants: {
        alone: 'No other variant of this product is in your catalog yet.',
      },
      variant: {
        hint: 'A product’s variants are offerings with their own price and stock: choose what sets this one apart —colour, size, finish or capacity— and its value. Every variant of the product uses the same attributes.',
        none: 'This offering is no variant of its product.',
        add: 'Add an attribute',
        remove: 'Remove attribute {{position}}',
      },
      kit: {
        hint: 'A kit sells several of your products together at one price. Each kit sold takes every product in it from that product’s own stock.',
        loading: 'Loading your offerings…',
        pick: 'Choose a product',
        unavailable: '{{name}} (can no longer be in a kit)',
        add: 'Add a product',
        remove: 'Remove product {{position}}',
        notCounted:
          'A kit is sold by the unit. Set this offering’s unit to pieces first.',
      },
      characteristicValues: {
        hint: 'What this product has for each characteristic its specification declares. Buyers filter by the dictionary ones. Effective at the next publication.',
        loading: 'Loading the specification…',
        none: 'This offering’s specification declares no characteristics.',
        noSpecification: 'This offering pins no specification.',
        requiredToPublish: '{{label}} (required to publish)',
        withUnit: '{{label}} ({{unit}})',
        boolean: { true: 'Yes', false: 'No' },
      },
      suggestions: {
        hint: 'Shown first beside this product, on its page, in the cart and at the till, before what buyers bought together. Up to four of your other products.',
        loading: 'Loading your offerings…',
        pick: 'Choose a product',
        add: 'Add a suggestion',
        remove: 'Remove suggestion {{position}}',
        missing: '{{name}} (no longer in your catalog)',
      },
      stockSource: {
        hint: "A box, a roll or a dozen is sold from another offering's stock: each one sold takes this much from it, so the box and the loose units share one balance.",
        loading: 'Loading your offerings…',
        none: 'None: it holds its own stock',
        factor: 'Each one takes',
        notCounted:
          'A presentation is sold by the unit. Set this offering’s unit to pieces first.',
      },
      regions: {
        holds: 'Under review by the platform',
        images: 'Images',
        prices: 'Prices',
        variants: 'Other variants',
        stock: 'Stock',
        movements: 'Stock movements',
      },
      images: {
        none: 'This specification has no images yet.',
        edit: 'Edit specification',
        shared:
          'The images belong to the specification: changing them changes every other offering that uses it too.',
        previous: 'Previous image',
        next: 'Next image',
        position: '{{index}} of {{total}}',
      },
    },
    // Where a price steps down by quantity (ADR 0082 §8): the form
    // `set-price-tiers` opens.
    price: {
      tiers: {
        hint: 'From each quantity on, the whole line costs the price you set here for the same quantity the base price is for. Each tier starts higher and costs less than the one before.',
        none: 'No volume prices: every quantity is charged the base price.',
        loading: 'Loading the product…',
        row: 'Tier {{position}}',
        remove: 'Remove tier {{position}}',
        add: 'Add a tier',
      },
    },
    /** A specification's page: its offerings, and how to offer it. */
    product: {
      characteristics: {
        hint: 'What a product of this version has: its thread, its length, whether it is galvanized. Pick a dictionary term so buyers filter by it across stores, or declare your own. Releasing the version freezes them.',
        loading: 'Loading the dictionary…',
        none: 'This version declares no characteristics.',
        row: 'Characteristic {{position}}',
        own: 'Your own (no term)',
        add: 'Add a characteristic',
        remove: 'Remove characteristic {{position}}',
      },
      regions: {
        offerings: 'Offerings of this product',
      },
    },
    wizard: {
      catalogImport: {
        title: 'Import catalog',
        validUnits: 'Units it reads: {{units}}.',
        steps: {
          mode: 'Mode',
          file: 'File',
          preview: 'Review',
        },
        mode: {
          question: 'How should the imported products be left?',
          draft: 'As drafts',
          draftHint:
            'They stay in design and unpublished, to be reviewed before they go on sale.',
          publish: 'Published',
          publishHint:
            'Each product is released and its offering goes on sale in the store as soon as it is imported.',
        },
        file: {
          prompt:
            'Choose a CSV or Excel sheet with one product per row. The first row holds the template’s headers.',
          label: 'Catalog sheet',
          template: 'Download the template',
          reading: 'Reading the sheet…',
          read: '{{file}}: {{ready}} rows ready, {{rejected}} with problems.',
          unreadable:
            'This file could not be read. Save it as CSV or as Excel (.xlsx).',
          required:
            'Choose a sheet with at least one product that can be imported.',
        },
        preview: {
          prompt: 'Review what will be imported before confirming.',
          coded:
            'Rows with a SKU: {{count}}. A row with the SKU of a product you already have updates its name, price and the way it is sold; a new one creates the product.',
          linked:
            'Rows naming other products by their SKU: {{count}}. “Variant of”, “Kit” and “Suggest with” name a product you already have, or an earlier row of this sheet.',
          ready: 'Rows to import: {{count}}',
          rejected: 'Rows that will not be imported: {{count}}',
          mode: 'Mode: {{mode}}',
          row: 'Row',
          column: 'Column',
          reason: 'Reason',
          failed: 'The import did not complete.',
        },
      },
      productSetup: {
        title: 'New product',
        launch: 'Guided new product',
        steps: {
          start: 'Source',
          source: 'Base product',
          identity: 'Identification',
          classification: 'Classification',
          summary: 'Summary',
        },
        start: {
          question: 'How do you want to start?',
          blank: 'From scratch',
          blankHint: 'Enter the details by hand.',
          duplicate: 'Duplicate an existing one',
          duplicateHint:
            'Start from a product already on file. The code is not copied: it identifies the original.',
        },
        source: {
          prompt: 'Pick the product to start from.',
          chosen: 'Base product: {{name}}',
          required: 'Pick a product to continue.',
        },
        summary: {
          prompt: 'Check what you entered before creating it.',
          origin: 'Source',
          originBlank: 'From scratch',
          originDuplicate: 'Duplicated from {{name}}',
          empty: 'Not set',
        },
        recap: 'You had already answered:',
        fits: {
          universal: 'Universal: fits any phone',
          universalShort: 'Universal',
          universalHint:
            'Choose this for chargers, cables and stands. It is not combined with models.',
        },
      },
    },
  },
  systemManagement: {
    nav: {
      section: 'System',
      configuration: 'Configuration',
    },
    configuration: {
      title: 'Platform configuration',
      description:
        'Parameters every service resolves at boot. Editing a value affects that service on its next start.',
      secretPlaceholder: '•••••• (unchanged)',
      secretHint:
        'Leaving this blank keeps the stored value. Typing a new one replaces it.',
    },
  },
};
