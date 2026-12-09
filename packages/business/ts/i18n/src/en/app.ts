type EsApp = typeof import('../es/app').app;

export const app: EsApp = {
  admin: {
    brand: 'r10c Admin',
    title: 'r10c · Marketplace admin',
    description: 'Back office for the r10c marketplace.',
    /** The two palettes the account menu offers (#530). */
    themes: {
      ocean: 'Ocean',
      midnight: 'Midnight',
    },
    home: {
      tiles: "Today's work",
      none: 'When you act for an organization, what needs your attention appears here.',
    },
    nav: {
      dashboard: 'Dashboard',
      account: 'Account',
    },
    // Una sesión de la tienda (ADR 0093) que llegó a la administración.
    buyerSession: {
      heading: 'This is a store account',
      body: 'You signed in as a buyer. The back office is for sellers and platform staff; your buyer account lives in the store.',
      toStore: 'Go to the store',
      signOut: 'Sign out',
    },
    menu: {
      trigger: 'Admin',
      preferences: 'Preferences',
      signOut: 'Sign out',
    },
    account: {
      title: 'Account',
      signedIn: 'Signed in',
      verified: 'Identity verified by marketplace-admin-service.',
      failed:
        'Could not verify your session with the backend. Try signing in again.',
      userId: 'User id:',
      subject: 'Subject:',
      session: 'Session:',
      roles: 'Roles:',
      none: '(none)',
      signingOut: 'Signing out…',
    },
    playground: 'Design System Playground',
  },
  auth: {
    brand: 'r10c Identity',
    title: 'r10c · Identity',
    description: 'Sign in to the r10c fleet.',
    signIn: {
      overline: 'Identity',
      title: 'Sign in',
      subtitle: 'Access the r10c marketplace fleet.',
      continue: 'Continue',
      hosted:
        'We will take you to r10c Identity to verify who you are. You can create an account, recover one, or use a second factor there.',
      errors: {
        providerUnavailable: 'We could not reach the identity provider.',
        invalidState: 'That sign-in link has expired. Please try again.',
        accountInactive: 'Your account is suspended.',
        accessDenied: 'You cancelled the sign-in.',
        invalidRequest: 'The provider’s response came back incomplete.',
        unexpected: 'Something went wrong signing you in.',
      },
    },
  },
  marketplace: {
    title: 'r10c · Marketplace',
    description: 'The r10c marketplace storefront.',
    overline: 'Storefront',
    heading: 'Marketplace',
    lead: "The same entifix design system as the admin app — driven by this app's own emerald brand palette. Switch light/dark below.",
    addToCart: 'Add to cart',
    buttons: {
      title: 'Buttons',
      subtitle: 'Same atoms, storefront brand.',
      primary: 'Primary',
      secondary: 'Secondary',
      ghost: 'Ghost',
      checkout: 'Checkout',
    },
    typography: {
      title: 'Typography',
      body: 'Body text scales fluidly with the viewport and follows the active palette.',
      caption: "Caption — brand colors come from this app's themes.css.",
    },
  },
  docs: {
    brand: 'r10c',
    title: 'r10c documentation',
    description:
      'What r10c does, who may do it and where each record lives, generated from the code.',
    languages: {
      title: 'Choose a language',
      es: 'Español',
      en: 'English',
    },
    home: {
      title: 'Home',
      description: 'Four doors into the same register, one per reader.',
      intro:
        'Every use case has exactly one page, generated from the capability register. Start from the door that is yours.',
      storybook: 'Storefront components (Storybook)',
      storybookNote:
        'The storefront components, each in its states, with its accessibility check.',
    },
    audiences: {
      title: 'Who it is for',
      developer: {
        title: 'Developers',
        description:
          'Every use case by domain, with the permissions it needs and the service crossings it takes.',
      },
      operator: {
        title: 'Platform operators',
        description:
          'Which role grants each permission, and which steps one service takes on behalf of another.',
      },
      merchant: {
        title: 'Merchants',
        description:
          'What a seller can do today, on which screen, and what does not exist yet.',
      },
      evaluator: {
        title: 'Evaluators',
        description:
          'What is built and what is planned, counted from the register rather than from a promise.',
      },
    },
    useCase: {
      id: 'Id',
      status: 'Status',
      domain: 'Domain',
      oda: 'ODA component',
      odaNone: 'No ODA analog',
      entities: 'Entities',
      subject: 'subject',
      permissions: 'Permissions',
      crossing: 'service crossing',
      crossings: 'Service crossings',
      roles: 'Roles that grant it',
      noRole: 'No role: a service or the buyer does it',
      screens: 'Screens',
      // A title's verb where an entry has none of its own (#787).
      readVerb: 'Read',
      writeVerb: 'Record',
      noScreen: 'No screen: another action invokes it',
      verticals: 'Verticals',
      allVerticals: 'All',
      notBuilt: 'Not in the code yet. The date is on the milestone, not here.',
      count: 'Use cases',
    },
    entityMap: {
      title: 'Entity map',
      description:
        'The entities this use case touches, with the parts each one owns and the records it points at.',
      from: 'From',
      member: 'Member',
      relation: 'Relation',
      to: 'To',
      store: 'Store',
      part: 'A part of its own',
      noStore: 'No store',
      noRelation:
        'Its metadata declares no composition, link or reference to another record.',
      kinds: {
        composition: 'Composition: written and read with its owner',
        link: 'Link',
        reference: 'Reference in the same store',
        id: 'Id in another store, never a link',
      },
      short: {
        composition: 'owns',
        link: 'link',
        reference: 'reference',
        id: 'id',
      },
    },
    api: {
      title: 'APIs',
      description:
        'Every operation each service serves, from the OpenAPI document it answers at $openapi.',
      intro:
        'Each page is generated at build time from the same assembly the service serves, with no server running, so it cannot drift from the service. Read-only: there is no playground, because almost every route needs a session or a crossing token.',
      operations: 'operations',
      operation: 'Operation',
      slice: 'Slice',
      download: 'The OpenAPI document',
      downloadNote: 'the JSON this page is drawn from.',
      name: 'Parameter',
      in: 'In',
      required: 'Required',
      type: 'Type',
      yes: 'Yes',
      no: 'No',
      noParameters: 'No parameters.',
      requestBody: 'Request body',
      noBody: 'No request body.',
      noContent: 'no body',
      failures: 'Failures',
      none: 'None',
      problem: 'Problem body',
      problemNote:
        'Every failure answers application/problem+json in this shape. Its code is the key of the errors catalog, and a client decides by the code, never by the status.',
      link: 'Its API',
    },
    flows: {
      title: 'Flows',
      description:
        'Each flow a sale goes through, step by step, composed by the same code the coordinator runs.',
      intro:
        'A flow is a routing slip: the coordinator composes it once, from a recipe and the facts it verified, and runs its steps in order on a durable engine. These are the flows of the MVP, each for one vendor.',
      diagram: 'The steps in order, with each branch a wait can take',
      interactive: 'Explore the diagram',
      static: 'Back to the static diagram',
      legendTitle: 'How to read it',
      legend: {
        pivot:
          'Thick border: the pivot. Before it every step can be undone; after it the flow only moves forward.',
        wait: 'Dotted border: a wait for an answer from outside the flow.',
        compensatable:
          'Dashed border: a step that is undone if a later step before the pivot fails.',
        retriable:
          'Plain border: a step that is retried until it succeeds, after the pivot.',
      },
      kinds: {
        pivot: 'Pivot',
        wait: 'Wait',
        compensatable: 'Undone on failure',
        retriable: 'Retried until it succeeds',
      },
      columns: {
        order: 'No.',
        step: 'Step',
        kind: 'Kind',
        service: 'Service',
        call: 'Call',
        undo: 'Undone by',
        when: 'Only when',
      },
      coordinator: 'The coordinator itself',
      notUndone: 'Not undone',
      always: 'Always',
      answeredWith: 'answered',
      outcomes: {
        confirmed: 'the seller confirmed the payment',
        cancelled: 'the payment did not arrive',
        delivered: 'delivered',
        refused: 'refused',
        unanswered: 'no report in time',
        received: 'reached the store',
      },
      lifecycles: {
        title: 'Lifecycles',
        intro:
          'Stock, settlement and vendor payouts are not flows: they are a movement ledger, a fold over two events and a run. Each step names what is already registered — a use case, a route, an event or a sweep — and the site does not build if a step names something that does not exist.',
        planned: 'planned, not built yet',
        kinds: {
          capability: 'Use case',
          route: 'Route',
          event: 'Event',
          sweep: 'Sweep',
        },
        columns: {
          order: 'No.',
          step: 'Step',
          kind: 'Kind',
          names: 'What it names',
        },
        items: {
          stock: {
            title: 'Stock, from receipt to sale',
            description:
              'Stock is a movement ledger: a quantity is never overwritten, and a purchase holds before it takes.',
            steps: {
              receive:
                'The vendor records a movement: goods in, a count or a write-off.',
              hold: 'At checkout the flow holds what was ordered. If there is not enough, the purchase is refused there.',
              convert: 'When the capture succeeds, the hold becomes a sale.',
              release:
                'If the flow fails before the capture, the hold is released.',
              expire:
                'A sweep releases a hold that was never paid for once it expires.',
              restore:
                'A cancellation or a return puts the goods back as a new movement.',
              announce:
                "Every change is announced, and the vendor's open tabs see it without a reload.",
              read: 'The vendor reads their stock position.',
            },
          },
          settlement: {
            title: 'Settling a sale',
            description:
              'Commission is written once the sale and its capture have both arrived, and reversed once the cancellation and its refund have both arrived.',
            steps: {
              terms:
                "The platform sets the vendor's commission terms. No vendor role can write them.",
              placed:
                "The placed order carries the vendor's lines and the sales channel.",
              captured: 'The capture says the money moved, and how much.',
              entries:
                'With both, the commission entries are written, at the terms in force at the sale.',
              cancelled: 'The cancellation says the sale is off.',
              refunded:
                'The refund says the money went back. With both, the entries are reversed by mirroring the originals, never by re-pricing them.',
              balance: 'The vendor sees what the next run will pay them.',
            },
          },
          payout: {
            title: 'Paying a vendor',
            description:
              'A run settles every unsettled entry into one payout per vendor, and the operator records the transfer that pays it.',
            steps: {
              run: 'The platform runs the settlement.',
              settled:
                'Every unsettled entry is assigned to that run, reversals included.',
              payout:
                'Each vendor has a payout: the gross less the commission. It may be negative and carry into the next one.',
              disburse:
                'The operator records the transfer and its reference; the run is paid once nothing in it is owed. A negative payout is netted out of the next run.',
            },
          },
        },
      },
      scenarios: {
        'checkout-card': {
          title: 'Storefront checkout, paid by card',
          description:
            'The buyer pays at checkout: stock is held, the order written, the money taken, and then the shipment opened.',
        },
        'checkout-cash-on-delivery': {
          title: 'Storefront checkout, cash on delivery',
          description:
            'The buyer pays the courier: the seller must accept cash on delivery, and no money moves at checkout.',
        },
        'checkout-payment-link': {
          title: 'Storefront checkout, paid by link',
          description:
            'The buyer pays off the platform: the order waits for the seller to confirm the payment, and lets its stock go if it never arrives.',
        },
        'checkout-counter': {
          title: 'Sale at the counter',
          description:
            'The seller sells in person: the same checkout, with the goods handed over on the spot instead of shipped.',
        },
        delivery: {
          title: 'Delivery, cash on delivery',
          description:
            'The seller dispatches the parcel and the flow waits for the courier: delivered closes the order, refused waits for the return.',
        },
        cancellation: {
          title: 'Cancelling a paid order',
          description:
            'The order is locked against dispatch, the money given back, the goods put back in stock and the order closed.',
        },
        return: {
          title: 'Taking back goods sold on account',
          description:
            'The returned lines are held, the refund of their share is recorded, the goods go back in stock, the customer’s account is credited and the return settles.',
        },
        'return-pickup': {
          title: 'A return a courier collects',
          description:
            'The seller accepted the buyer’s request: a courier is sent, and the money goes back only once the goods reach the store. If they never arrive, the pickup is withdrawn and the return released.',
        },
        adjustment: {
          title: 'Adjusting a measured line before payment',
          description:
            'The buyer accepts what the seller measured: the adjustment is claimed, the hold takes the new quantity and the order is rewritten at the same unit price.',
        },
      },
      steps: {
        flow: { commit: 'Commit point: nothing to charge now' },
        fulfilment: {
          'await-delivery': 'Wait for the courier’s report',
          'await-return': 'Wait for the parcel to come back',
          dispatch: 'Dispatch the parcel',
          hold: 'Hold the shipment',
          open: 'Open the shipment',
          'open-confirmed': 'Open the confirmed order’s shipment',
          'open-pickup': 'Send a courier to collect',
          'await-pickup': 'Wait for the goods to reach the store',
          withdraw: 'Withdraw the shipment',
        },
        order: {
          'await-payment': 'Wait for the payment',
          'claim-return': 'Hold the returned lines',
          'claim-cancel': 'Claim the order for cancelling',
          close: 'Close the order',
          'close-cancelled': 'Close the order cancelled',
          'close-fulfilled': 'Close the order fulfilled',
          confirm: 'Confirm the order',
          'mark-dispatched': 'Mark the order handed over',
          'mark-shipped': 'Mark the order shipped',
          'notify-buyer': 'Mail the buyer the receipt',
          'open-group': 'Open the buyer’s receipt',
          'payment-decision': 'Wait for the seller’s decision',
          'settle-return': 'Settle the return',
          'release-return': 'Release the return',
          'settle-return-collected': 'Settle the return received',
          'claim-adjustment': 'Claim the adjustment',
          'apply-adjustment': 'Rewrite the adjusted order',
          write: 'Write the seller’s order',
        },
        payment: {
          capture: 'Take the money',
          'cod-eligible': 'Check cash on delivery is allowed',
          'record-collection': 'Record the cash collected',
          'record-confirmation': 'Record the confirmed payment',
          refund: 'Give the money back',
          'refund-after-delivery': 'Give the money back once the goods arrive',
        },
        sales: {
          'credit-account': 'Credit the return to the customer’s account',
          'credit-account-collected':
            'Credit what arrived to the customer’s account',
        },
        stock: {
          convert: 'Turn the hold into a sale',
          release: 'Release the hold',
          reserve: 'Hold the stock',
          restore: 'Put the goods back in stock',
          resize: 'Resize the hold to what was measured',
          'restore-collected': 'Put what arrived back in stock',
        },
      },
    },
    statuses: {
      implemented: 'Built',
      planned: 'Planned',
      'in-design': 'In design',
    },
    guides: {
      title: 'Guides by vertical',
      description:
        'From opening the store to collecting the commission, for each kind of merchant in the MVP.',
      inSpanish: '(in Spanish, the language of the merchants they are for)',
    },
    demo: {
      title: 'Demo script',
      description:
        'Each step of the demo per vertical, who takes it, on which screen and from which staged moment.',
      stage:
        'Before showing it: `pnpm run demo:stage` leaves every moment on a freshly reset lab, through the same flows a merchant uses. Katherine (`katherine@example.com`) is the buyer; each store is run by its admin, and Mary (`mary@example.com`) is the hardware store’s cashier. Every seeded account uses the password `Password123!`.',
      sheets: 'Sample sheets',
      sheetsIntro:
        'The customer sheet is already loaded by the stage; the price sheet is loaded live.',
      customersSheet: 'Customers',
      pricesSheet: 'Prices per customer',
      step: 'Step',
      who: 'Who',
      screen: 'Screen',
      startsFrom: 'Starts from',
      useCase: 'Use case',
      receiptOnly: 'By the receipt, no permission',
      personas: {
        buyer: 'Katherine, the buyer',
        vendor: 'The store’s admin',
        operator: 'Ada, the platform’s operator',
        staff: 'Mary, the hardware store’s cashier',
      },
      moments: {
        live: 'Nothing staged: done live',
        'customers-imported':
          'The store’s customers, already loaded from its sheet',
        'buyer-linked': 'Katherine, linked to her account at the store',
        delivered: 'One of Katherine’s orders, delivered',
        overdue: 'Constructora Sol, with an overdue balance and its interest',
        'on-account': 'A purchase of Katherine’s on her account',
        measured:
          'A measured cut of cable, waiting for its adjustment before payment',
        adjusted:
          'Another measured cut, with an adjustment proposed and waiting on Katherine',
        returning: 'A return Katherine asked for, waiting on the store',
        rated: 'The hammer, rated by those who received it',
      },
      steps: {
        'open-a-shop': 'Ada opens a shop and invites its admin',
        'go-into-a-shop':
          'Ada goes into the hardware store, read-only, to help Alan',
        'define-a-role': 'Alan says what the Cajero role may do',
        'cashier-sells':
          'Mary, the cashier, sells at the counter and finds no price to change',
        'see-who-went-in':
          'Alan sees in the shop’s log who from the platform went in, and why',
        'buy-by-the-metre':
          'Katherine buys cable by the metre and pays on delivery',
        'buy-by-the-yard': 'Katherine buys faux leather by the yard',
        'my-account':
          'Katherine sees her credit and her movements in Mi cuenta',
        'buy-on-account':
          'Katherine buys on her account, at the price she was given',
        'ask-to-return': 'Katherine asks to return part of a delivered order',
        'accept-return-by-courier':
          'The store accepts the return and sends a courier for it',
        'record-pickup':
          'The store records that the courier picked the parcel up',
        'adjust-measured-cut': 'The store adjusts the cut to what it measured',
        'accept-adjustment':
          'Katherine accepts the adjustment and the payment waits for the new total',
        'overdue-statement':
          'The store opens the overdue statement with its interest',
        'mail-statement': 'The store mails the statement',
        'load-price-sheet':
          'The store loads prices per customer from the sheet',
        'sell-at-the-counter':
          'The store sells at the counter on the customer’s account',
        'see-ratings': 'Katherine sees the hammer’s rating',
        'filter-by-my-phone': 'Katherine filters by her phone’s model',
        'dispatch-with-a-guide': 'The store records the guide and dispatches',
        'decline-return': 'The store declines a return and says why',
        'own-prices': 'The store sees a customer’s own prices',
        'take-back-at-the-counter':
          'The store takes a return back at the counter',
      },
    },
    // A domain as a merchant reads it, never its ODA name (#787).
    domains: {
      'party-management': 'People and organizations',
      'access-management': 'Access and roles',
      config: 'Configuration',
      authn: 'Sign-in',
      'product-configuration-management': 'Products and offerings',
      'catalog-reference': 'Brands and categories',
      'marketplace-catalog': 'Published catalog',
      'marketplace-vendor': 'Published sellers',
      'stock-management': 'Stock',
      'order-management': 'Orders',
      'payment-management': 'Payments',
      'settlement-management': 'Settlements and commission',
      'sales-management': 'Sales channels',
      'shipping-order-management': 'Shipments',
    },
    // A screen that is not an entity's list, by the name its menu shows.
    screens: {
      'page:/account/organization': 'My organization',
      'page:/account/modules': 'Modules',
      'page:/account/sessions': 'Sessions',
      'storefront:cart': 'Cart',
      'storefront:checkoutReview': 'Review the order',
      'wizard:product-setup': 'New product',
      'wizard:counter-sale': 'Sell at the counter',
      'wizard:catalog-import': 'Import catalog',
      'wizard:customer-import': 'Import customers',
      'wizard:customer-price-import': 'Import customer prices',
      'storefront:search': 'Store search',
      'storefront:category': 'Store category',
      'storefront:orderStatus': 'Order page',
      'storefront:orderFind': 'Find my order',
      'storefront:orderAccess': 'Open my order',
      'storefront:account': 'My account',
      'storefront:accountLink': 'Link my account',
      'storefront:accountCredit': 'My credit with a seller',
    },
    verticals: {
      hardware: 'Hardware store',
      'phone-accessories': 'Phone accessories',
      'shoemaking-supplies': 'Shoemaking supplies',
    },
    catalog: {
      title: 'Services',
      description:
        'Each slice with what it deploys, the stores it writes and the APIs and events it exposes, derived from tools/slices.',
      storesTitle: 'Stores',
      storesDescription:
        'Each store with its plane, its partitioning and its single writer.',
      kind: 'Kind',
      kinds: {
        domain: 'Domain',
        system: 'System',
        component: 'Component',
        resource: 'Resource',
        api: 'API',
      },
      slice: 'Slice',
      status: 'Status',
      sliceStatuses: { active: 'Active', planned: 'Planned' },
      domains: 'Domains',
      noDomain: 'None: a platform slice',
      deployments: 'Deployments',
      noDeployment: 'None yet',
      port: 'Port',
      inspector: 'Inspector',
      tags: 'Tags',
      coDeployedWith: 'Co-deployed with',
      stores: 'Stores it writes',
      noStore: 'None',
      exposedAPIs: 'APIs it exposes',
      dependantAPIs: 'APIs it calls',
      publishedEvents: 'Events it publishes',
      subscriptions: 'Subscriptions',
      subscription: {
        event: 'Event',
        mode: 'Mode',
        attempts: 'Attempts',
        dedupe: 'Dedupe',
      },
      none: 'None',
      plane: 'Plane',
      planes: {
        control: 'Control',
        platform: 'Platform',
        tenant: 'Tenant',
      },
      partitioning: 'Partitioning',
      partitionings: {
        single: 'One shared database',
        'per-organization': 'One database per organization',
      },
      truth: 'Truth',
      systemOfRecord: 'System of record',
      projectionOf: 'Projection of',
      writer: 'Single writer',
      hosts: 'Domains it hosts',
      noHosts: 'None: it holds records that are not entities',
      binding: 'Why they share a store',
      useCases: 'Use cases in the domain',
      package: 'Package',
      capability: 'Capability',
      store: 'Store',
      map: 'Store map by plane',
      mapDescription:
        'The stores grouped by plane, with the slice that writes each one and an arrow for each projection.',
      mapLink: 'See the map',
      landscape: {
        title: 'System landscape',
        description:
          'From the browser to the database: the origins, the edge, the Next apps, every service with its slice, the stores it writes and the engine each store lives on.',
        link: 'See the system landscape',
        columns: {
          origin: 'Origin',
          edge: 'Edge',
          app: 'Next app',
          service: 'Service · slice',
          store: 'Store',
          engine: 'Engine',
        },
        edge: 'Envoy',
        edgeNote: 'routes each origin to its app',
        realtime: 'live stream',
        nextOn: 'Next on',
        slice: 'slice',
        onBus: 'on the bus',
        engines: {
          mongodb: 'MongoDB',
          postgres: 'PostgreSQL',
          redis: 'Redis',
          object: 'Object store',
          bus: 'RabbitMQ',
        },
        engineNotes: {
          mongodb: 'tenant: one database per organization',
          postgres: 'configuration and the flow journal',
          redis: 'sessions',
          object: 'fs in the lab, Cloud Storage in the cloud',
          bus: 'events between slices',
        },
        tableTitle: 'The same facts, as a table',
        port: 'Port',
        stores: 'Stores (engine)',
      },
    },
  },
};
