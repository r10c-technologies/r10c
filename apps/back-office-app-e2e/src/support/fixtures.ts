// The fleet's locales, declared before a handler parses a query: a category's
// name is localized (#573), and the picker queries it as `name.<locale>`,
// which entifix refuses for a locale this process never declared.
import '@r10c/business-ts-i18n/locales';

import {
  describeEntityStateRules,
  describeEntityUseCases,
  problemOf,
  UnavailableInState,
} from '@entifix/core';
import {
  configurationHandler,
  entityBackendHandlers,
  http,
  HttpResponse,
} from '@entifix/testing-e2e/fixtures';
import {
  defineEntifixE2eTest,
  seedSession,
} from '@entifix/testing-e2e/playwright';
import type { Locator, Page } from '@playwright/test';
import { UserDevice, UserIdentity } from '@r10c/business-ts-authn';
import {
  DeviceModel,
  DictionaryTerm,
  ProductBrand,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import { InvalidBody } from '@r10c/business-ts-common';
import { Configuration } from '@r10c/business-ts-configuration';
import {
  OfferingHold,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import { PublishedVendor } from '@r10c/business-ts-marketplace-vendor';
import {
  ProductOrder,
  ProductReturn,
  ReturnRequest,
} from '@r10c/business-ts-order-management';
import { Organization } from '@r10c/business-ts-party-management';
import {
  CatalogImport,
  ProductOffering,
  ProductOfferingPrice,
  ProductSpecification,
} from '@r10c/business-ts-product-configuration-management';
import {
  Customer,
  CustomerImport,
  SalesChannel,
} from '@r10c/business-ts-sales-management';
import { PriceTiersInvalid } from '@r10c/business-ts-sales-vocabulary';
import {
  Agreement,
  CommissionEntry,
  SettlementRun,
  VendorPayout,
} from '@r10c/business-ts-settlement-management';
import {
  ShippingOrder,
  ShippingOrderNotTransitionable,
} from '@r10c/business-ts-shipping-order-management';
import {
  Reservation,
  StockItem,
  StockMovement,
} from '@r10c/business-ts-stock-management';

import {
  brandSeed,
  catalogImportSeed,
  categorySeed,
  deviceModelSeed,
  dictionaryTermSeed,
  productSeed,
} from './catalog-seed';
import {
  customerImportSeed,
  customerSeed,
  customerStatementSeed,
  publishedOfferingSeed,
  salesChannelSeed,
} from './sales-seed';
import {
  agreementSeed,
  commissionEntrySeed,
  settlementRunSeed,
  vendorPayoutSeed,
} from './settlement-seed';
import {
  reservationSeed,
  stockItemSeed,
  stockMovementSeed,
} from './stock-seed';

/** Where the admin app is served, and where its adapters look for the services. */
export const APP_URL = process.env['BASE_URL'] ?? 'http://localhost:3001';
export const SERVICE_URL = 'http://localhost:3101/api';
/**
 * The second catalog backend. ADR 0022 moved brand and category out of the
 * tenant plane into `catalog-reference`, which marketplace-service owns, so the
 * app composes their URLs from a different configuration key. Stubbing them on
 * `:3101` is what let the brand pages break in a real fleet while this suite
 * stayed green — the fixture was wrong in exactly the same way the app was.
 */
export const REFERENCE_SERVICE_URL = 'http://localhost:3100/api';

/**
 * The third backend. Stock is tenant-plane and its own slice, so the app
 * composes its URLs from a third configuration key — stubbing it on `:3101`
 * would repeat the mistake the comment above records.
 */
export const STOCK_SERVICE_URL = 'http://localhost:3108/api';

/**
 * The fourth backend. Sales is tenant-plane and its own slice, so the app
 * composes its URLs from a fourth configuration key.
 */
export const SALES_SERVICE_URL = 'http://localhost:3109/api';

/**
 * The fifth backend. Settlement is **control** plane rather than tenant, so the
 * app composes its URLs from a fifth configuration key for a different reason
 * than the two above: there is no tenancy in the path at all, and what narrows a
 * read is a predicate built from the session the proxy carries upstream.
 */
export const SETTLEMENT_SERVICE_URL = 'http://localhost:3107/api';
/** Where the order screens' adapters reach order-service under `mock`. */
export const ORDER_SERVICE_URL = 'http://localhost:3105/api';

export const FULFILMENT_SERVICE_URL = 'http://localhost:3110/api';
/** config-service, which the system-management screens list and edit. */
export const CONFIG_SERVICE_URL = 'http://localhost:3190/api';

export const BRAND_URL = `${REFERENCE_SERVICE_URL}/product-brand`;
export const CATEGORY_URL = `${REFERENCE_SERVICE_URL}/product-category`;
export const DEVICE_MODEL_URL = `${REFERENCE_SERVICE_URL}/device-model`;
export const DICTIONARY_TERM_URL = `${REFERENCE_SERVICE_URL}/dictionary-term`;
export const PRODUCT_URL = `${SERVICE_URL}/product-specification`;
export const CATALOG_IMPORT_URL = `${SERVICE_URL}/catalog-import`;
/** The import verb, posted by the wizard through the catalog's proxy. */
export const CATALOG_IMPORT_VERB_URL = `${APP_URL}/api/admin/catalog-import/import`;

/**
 * The configuration values the REST adapters need in order to build their URLs.
 * In `live` the app resolves them from config-service instead.
 */
const CONFIGURATION = {
  uri: [
    { key: 'marketplace-admin-service-domain', value: SERVICE_URL },
    { key: 'marketplace-service-domain', value: REFERENCE_SERVICE_URL },
    { key: 'stock-service-domain', value: STOCK_SERVICE_URL },
    { key: 'sales-service-domain', value: SALES_SERVICE_URL },
    { key: 'settlement-service-domain', value: SETTLEMENT_SERVICE_URL },
    { key: 'order-service-domain', value: ORDER_SERVICE_URL },
    { key: 'fulfilment-service-domain', value: FULFILMENT_SERVICE_URL },
    { key: 'config-service-domain', value: CONFIG_SERVICE_URL },
  ],
};

const { handlers, backend } = entityBackendHandlers(ProductBrand, {
  baseUrl: BRAND_URL,
  seed: brandSeed,
});

/**
 * The other two catalog entities, so a journey through the product form has both
 * relations to pick from. One backend per entity, because each serves the routes
 * of its own collection.
 */
const categories = entityBackendHandlers(ProductCategory, {
  baseUrl: CATEGORY_URL,
  seed: categorySeed,
});
const deviceModels = entityBackendHandlers(DeviceModel, {
  baseUrl: DEVICE_MODEL_URL,
  seed: deviceModelSeed,
});
const dictionaryTerms = entityBackendHandlers(DictionaryTerm, {
  baseUrl: DICTIONARY_TERM_URL,
  seed: dictionaryTermSeed,
});
const products = entityBackendHandlers(ProductSpecification, {
  baseUrl: PRODUCT_URL,
  seed: productSeed,
});

const stockItems = entityBackendHandlers(StockItem, {
  baseUrl: `${STOCK_SERVICE_URL}/stock-item`,
  seed: stockItemSeed,
});
const stockMovements = entityBackendHandlers(StockMovement, {
  baseUrl: `${STOCK_SERVICE_URL}/stock-movement`,
  seed: stockMovementSeed,
});
const reservations = entityBackendHandlers(Reservation, {
  baseUrl: `${STOCK_SERVICE_URL}/reservation`,
  seed: reservationSeed,
});

const salesChannels = entityBackendHandlers(SalesChannel, {
  baseUrl: `${SALES_SERVICE_URL}/sales-channel`,
  seed: salesChannelSeed,
});

const customers = entityBackendHandlers(Customer, {
  baseUrl: `${SALES_SERVICE_URL}/customer`,
  seed: customerSeed,
});

/** What each customer import did, read-only (ADR 0088 §8). */
const customerImports = entityBackendHandlers(CustomerImport, {
  baseUrl: `${SALES_SERVICE_URL}/customer-import`,
  seed: customerImportSeed,
});

/** The customer import verb, posted by the wizard through the sales proxy. */
export const CUSTOMER_IMPORT_VERB_URL = `${APP_URL}/api/sales/customer-import/import`;

/**
 * The import verb as the service answers it: the record, under the request's
 * key, every row written. A spec that needs to see the body overrides it.
 */
const customerImportVerbHandlers = [
  http.post(CUSTOMER_IMPORT_VERB_URL, async ({ request }) => {
    const body = (await request.json()) as {
      fileName: string;
      rows: unknown[];
    };
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'customer-import' },
      data: {
        ...customerImportSeed[0],
        fileName: body.fileName,
        status: 'completed',
        rowCount: body.rows.length,
        createdCount: body.rows.length,
        rejectedCount: 0,
        rejections: undefined,
      },
    });
  }),
];

export const CUSTOMER_PRICE_IMPORT_VERB_URL = `${APP_URL}/api/sales/customer-import/import-prices`;

/** The price sheet's verb as the service answers it: every row written. */
const customerPriceImportVerbHandlers = [
  http.post(CUSTOMER_PRICE_IMPORT_VERB_URL, async ({ request }) => {
    const body = (await request.json()) as {
      fileName: string;
      rows: unknown[];
    };
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'customer-import' },
      data: {
        ...customerImportSeed[0],
        fileName: body.fileName,
        sheet: 'prices',
        status: 'completed',
        rowCount: body.rows.length,
        createdCount: body.rows.length,
        rejectedCount: 0,
        rejections: undefined,
      },
    });
  }),
];

/** What each customer verb was sent, in order, for a journey to assert. */
export const customerVerbs: Array<{
  readonly verb: string;
  readonly body: unknown;
}> = [];

/**
 * The customer's verbs and statement as sales-service answers them
 * (ADR 0088): a price list saved at its next revision, a limit and a payment
 * recorded, and the statement the record page reads through the app's own
 * proxy.
 */
const customerHandlers = [
  http.post(
    `${SALES_SERVICE_URL}/customer/:id/:verb`,
    async ({ params, request }) => {
      const verb = String(params['verb']);
      const body = await request.json().catch(() => undefined);
      customerVerbs.push({ verb, body });
      const [seeded] = customerSeed;
      if (verb === 'set-prices')
        return HttpResponse.json({
          meta: { type: 'entity', entity: 'customer' },
          data: {
            ...seeded,
            prices: (body as { prices?: unknown } | undefined)?.prices,
            revision: 2,
          },
        });
      // A statement mailed, or an invitation, answers the customer it went
      // to (ADR 0088 §9, ADR 0093 §3).
      if (verb === 'send-statement' || verb === 'invite-buyer')
        return HttpResponse.json({
          meta: { type: 'entity', entity: 'customer' },
          data: seeded,
        });
      if (verb === 'set-credit-limit')
        return HttpResponse.json({
          meta: { type: 'entity', entity: 'customer-account' },
          data: {
            id: String(params['id']),
            balance: customerStatementSeed.balance,
            creditLimit: (body as { creditLimit?: number } | undefined)
              ?.creditLimit,
            currency: 'GTQ',
            version: 1,
          },
        });
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'account-movement' },
        data: {
          id: 'movement-3',
          customerId: String(params['id']),
          kind: 'payment',
          amount: -((body as { amount?: number } | undefined)?.amount ?? 0),
          currency: 'GTQ',
          recordedAt: '2026-11-30T15:00:00.000Z',
        },
      });
    },
  ),
  http.get(`${APP_URL}/api/sales/customer/:id/statement`, () =>
    HttpResponse.json(customerStatementSeed),
  ),
];

/**
 * The affordance documents the stock screens read, **captured verbatim from the
 * running service** rather than invented.
 *
 * They are the whole mechanism the stock surface depends on: `stock-item` and
 * `reservation` answer `["read"]` because no role holds a write for them and no
 * save route exists, so the generated form withholds Save and the screen is
 * read-only without a single client-side flag. `stock-movement` answers
 * `["read","write"]`, which is what makes recording a movement the one write in
 * the domain.
 *
 * ⚠️ They are served from the **app's own** `/api/stock/...` proxy path, not
 * from `STOCK_SERVICE_URL`: `stock-crud.tsx` builds its metadata source as an
 * app-relative URL so the browser never holds a backend address, and stubbing
 * the backend path instead would leave these unstubbed and every screen
 * pre-ADR-0026.
 */
const stockMetadataHandlers = (
  [
    ['stock-item', ['read']],
    ['stock-movement', ['read', 'write']],
    ['reservation', ['read']],
  ] as const
).map(([entity, actions]) =>
  http.get(`${APP_URL}/api/stock/${entity}/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity },
      data: { actions, useCases: [] },
    }),
  ),
);

const agreements = entityBackendHandlers(Agreement, {
  baseUrl: `${SETTLEMENT_SERVICE_URL}/agreement`,
  seed: agreementSeed,
});

const commissionEntries = entityBackendHandlers(CommissionEntry, {
  baseUrl: `${SETTLEMENT_SERVICE_URL}/commission-entry`,
  seed: commissionEntrySeed,
});

const settlementRuns = entityBackendHandlers(SettlementRun, {
  baseUrl: `${SETTLEMENT_SERVICE_URL}/settlement-run`,
  seed: settlementRunSeed,
});

const vendorPayouts = entityBackendHandlers(VendorPayout, {
  baseUrl: `${SETTLEMENT_SERVICE_URL}/vendor-payout`,
  seed: vendorPayoutSeed,
});

/**
 * Every shop, as the operator's Organizaciones screen reads it through the
 * app's own `/api/organization` proxy (ADR 0097): one selling with its fiscal
 * identity and its terms on file, one just opened, one suspended.
 */
export const ORGANIZATION_SEED = [
  {
    id: 'e2e-organization',
    name: 'Ferretería El Martillo',
    slug: 'e2e-organization',
    status: 'active',
    taxId: '10000003',
    legalName: 'Ferretería El Martillo, S.A.',
  },
  {
    id: 'org-new',
    name: 'Tienda Nueva',
    slug: 'tienda-nueva',
    status: 'active',
  },
  {
    id: 'org-paused',
    name: 'Tienda Pausada',
    slug: 'tienda-pausada',
    status: 'suspended',
    statusReason: 'Pago pendiente',
  },
];

/** What each operator verb was sent, in order, keyed by its path. */
export const organizationCalls: { path: string; body: unknown }[] = [];

const organizations = entityBackendHandlers(Organization, {
  baseUrl: `${APP_URL}/api/organization`,
  seed: ORGANIZATION_SEED,
});

const shopHandlers = [
  http.get(`${APP_URL}/api/organization/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'organization' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(Organization),
      },
    }),
  ),
  http.post(`${APP_URL}/api/organization/onboard`, async ({ request }) => {
    organizationCalls.push({ path: 'onboard', body: await request.json() });
    return HttpResponse.json({
      organizationId: 'org-new',
      adminUserId: 'user-new',
    });
  }),
  http.get(`${APP_URL}/api/organization/:id/entitlement`, ({ params }) =>
    HttpResponse.json({ id: params['id'], domains: ['stock-management'] }),
  ),
  http.post(
    `${APP_URL}/api/organization/:id/:verb`,
    async ({ params, request }) => {
      organizationCalls.push({
        path: `${String(params['id'])}/${String(params['verb'])}`,
        body: await request.json().catch(() => undefined),
      });
      return HttpResponse.json({});
    },
  ),
];

/**
 * What the next settlement run will pay the seeded vendor (#562), as the
 * same-origin proxy answers it: settlement-service's own fold, which the home's
 * balance tile shows and never sums itself (#563).
 */
export const VENDOR_BALANCE = {
  amount: 12_550,
  currency: 'GTQ',
  unsettledEntries: 3,
} as const;

const balanceHandlers = [
  http.get(`${APP_URL}/api/settlement/vendor-balance`, () =>
    HttpResponse.json(VENDOR_BALANCE),
  ),
];

/**
 * The settlement screens' affordance documents, served from the **app's own**
 * `/api/settlement/...` proxy path for the reason the stock ones are.
 *
 * ⚠️ **`agreement` answers `["read"]`, not `["read","write"]`**, and that is the
 * assertion rather than a conservative fixture. No role holds
 * `settlement-management:agreement:write` — an `admin` who could write it could
 * set their own commission to zero — so the form an `admin` opens offers no
 * Save, with no client-side flag anywhere. The other three are read-only because
 * a fold produces them and nobody authors them.
 */
/** Every transfer recorded against a payout in this run. */
export const disbursements: { id: string; body: unknown }[] = [];

const settlementMetadataHandlers = [
  ...(
    [
      ['agreement', ['read']],
      ['commission-entry', ['read']],
      ['settlement-run', ['read']],
    ] as const
  ).map(([entity, actions]) =>
    http.get(`${APP_URL}/api/settlement/${entity}/$metadata`, () =>
      HttpResponse.json({
        meta: { type: 'entityMetadata', entity },
        data: { actions, useCases: [] },
      }),
    ),
  ),
  // A payout carries `disburse`, offered while it is owed (ADR 0058 §9).
  http.get(`${APP_URL}/api/settlement/vendor-payout/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'vendor-payout' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(VendorPayout),
      },
    }),
  ),
  // Through the app's proxy to settlement-service, as the browser posts it.
  http.post(
    `${SETTLEMENT_SERVICE_URL}/vendor-payout/:id/disburse`,
    async ({ params, request }) => {
      disbursements.push({
        id: String(params['id']),
        body: await request.json(),
      });
      return HttpResponse.json({
        meta: { type: 'vendorPayoutDisbursement' },
        data: { status: 'disbursed', runPaid: false },
      });
    },
  ),
];

/**
 * The channel screens' affordance document, served from the **app's own**
 * `/api/sales/...` proxy path for the reason the stock ones are: the metadata
 * source is app-relative so the browser never holds a backend address, and
 * stubbing the backend path would leave these unstubbed and every screen
 * pre-ADR-0026.
 *
 * `["read","write","delete"]`, unlike stock's: a vendor authors their own
 * channels, so the generated form really does offer Save.
 */
const salesMetadataHandlers = [
  http.get(`${APP_URL}/api/sales/sales-channel/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'sales-channel' },
      data: { actions: ['read', 'write', 'delete'], useCases: [] },
    }),
  ),
  // A customer is saved and never deleted, and carries its three verbs.
  http.get(`${APP_URL}/api/sales/customer/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'customer' },
      data: {
        actions: ['read', 'write'],
        useCases: describeEntityUseCases(Customer),
      },
    }),
  ),
  // Read, and written only by its verb, which its wizard opens — so no Save,
  // no Delete and no "New".
  http.get(`${APP_URL}/api/sales/customer-import/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'customer-import' },
      data: { actions: ['read'], useCases: [] },
    }),
  ),
];

/** One paid vendor order: the one a cancel journey cancels. */
export const PAID_ORDER_ID = 'product-order-paid-1';

/** What that order is called: its number, never its id (ADR 0076 §5). */
export const PAID_ORDER_NUMBER = '7KQ4-M2XD';

/** A payment-link order still waiting for its payment (ADR 0081). */
export const AWAITING_LINK_ORDER_ID = 'product-order-awaiting-link-1';

/** A fulfilled order a return journey takes goods back from (ADR 0089). */
export const FULFILLED_ORDER_ID = 'product-order-fulfilled-1';

/** The return every mocked `return` verb starts, and a spec settles. */
export const RETURN_FLOW_ID = 'return-flow-1';

/** Every return the order screen asked for in this run, with its body. */
export const returnsAsked: { orderId: string; body: unknown }[] = [];

/** The order a mocked till sale writes, under the checkout's own id. */
export const TILL_ORDER_NUMBER = '7KQ4-T1LL';

const productOrders = entityBackendHandlers(ProductOrder, {
  baseUrl: `${ORDER_SERVICE_URL}/product-order`,
  seed: [
    {
      id: 'product-order-till-1',
      number: TILL_ORDER_NUMBER,
      buyerId: 'e2e-organization',
      vendorId: 'e2e-organization',
      groupId: 'till-flow-1',
      paymentMethod: 'cash',
      status: 'paid',
      placedAt: '2026-11-03T12:00:00.000Z',
      totalAmount: 6499,
      currency: 'GTQ',
      items: [],
    },
    {
      id: AWAITING_LINK_ORDER_ID,
      number: '7KQ4-M2XE',
      buyerId: 'buyer-1',
      vendorId: 'e2e-organization',
      groupId: 'group-2',
      paymentMethod: 'link',
      status: 'awaiting-payment',
      placedAt: '2026-11-03T11:00:00.000Z',
      items: [
        {
          offeringId: 'product-offering-1',
          name: 'Aurora Desk Lamp',
          specificationId: 'spec-1',
          specificationVersion: 1,
          saleUnit: 'UN',
          quantity: 1,
          amount: 25,
          pricePer: 1,
          lineTotal: 25,
          currency: 'GTQ',
        },
      ],
    },
    {
      id: FULFILLED_ORDER_ID,
      number: '7KQ4-RTRN',
      buyerId: 'buyer-1',
      vendorId: 'e2e-organization',
      groupId: 'group-3',
      paymentMethod: 'cash',
      status: 'partially-returned',
      currency: 'GTQ',
      placedAt: '2026-11-02T10:00:00.000Z',
      fulfilledAt: '2026-11-02T10:05:00.000Z',
      returnedAmount: 25,
      items: [
        {
          offeringId: 'product-offering-1',
          name: 'Aurora Desk Lamp',
          specificationId: 'spec-1',
          specificationVersion: 1,
          saleUnit: 'UN',
          quantity: 3,
          returnedQuantity: 1,
          returningQuantity: 0,
          amount: 25,
          pricePer: 1,
          lineTotal: 75,
          currency: 'GTQ',
        },
      ],
    },
    {
      id: PAID_ORDER_ID,
      number: PAID_ORDER_NUMBER,
      buyerId: 'buyer-1',
      vendorId: 'e2e-organization',
      groupId: 'group-1',
      paymentMethod: 'card',
      status: 'paid',
      // The seller's fiscal identity and the currency, which every placed
      // order carries (ADR 0078 §6).
      sellerTaxId: '1234567-8',
      sellerLegalName: 'Ferretería El Martillo, S.A.',
      sellerEstablishmentCode: '1',
      currency: 'GTQ',
      placedAt: '2026-11-03T10:00:00.000Z',
      items: [
        {
          offeringId: 'product-offering-1',
          name: 'Aurora Desk Lamp',
          specificationId: 'spec-1',
          specificationVersion: 1,
          saleUnit: 'UN',
          quantity: 2,
          amount: 25,
          pricePer: 1,
          lineTotal: 50,
          currency: 'GTQ',
        },
      ],
    },
  ],
});

/**
 * The order screens' affordance document, on the app's own `/api/order/...`
 * proxy path, with the verbs the entity declares — `cancel` among them.
 */
const orderMetadataHandlers = [
  http.get(`${APP_URL}/api/order/product-order/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-order' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(ProductOrder),
      },
    }),
  ),
];

/** The returns of the fulfilled order: one settled, with its credit note. */
const productReturns = entityBackendHandlers(ProductReturn, {
  baseUrl: `${ORDER_SERVICE_URL}/product-return`,
  seed: [
    {
      id: 'product-return-1',
      orderId: FULFILLED_ORDER_ID,
      orderNumber: '7KQ4-RTRN',
      vendorId: 'e2e-organization',
      groupId: 'group-3',
      paymentMethod: 'cash',
      status: 'settled',
      lines: [],
      amount: 25,
      currency: 'GTQ',
      reason: 'No encendía',
      recordedBy: 'staff-1',
      recordedAt: '2026-11-03T10:00:00.000Z',
      fiscalDocumentType: 'NCRE',
      fiscalAuthorization: 'NC-0001',
    },
  ],
});

/**
 * The staff `return` verb, answered as order-service does (ADR 0089): `202`
 * with the return to follow, whose outcome the push stream brings.
 */
const returnHandlers = [
  http.post(
    `${ORDER_SERVICE_URL}/product-order/:id/return`,
    async ({ params, request }) => {
      returnsAsked.push({
        orderId: String(params['id']),
        body: await request.json().catch(() => undefined),
      });
      return HttpResponse.json(
        {
          meta: { type: 'flowAccepted', entity: 'product-order' },
          data: {
            flowId: RETURN_FLOW_ID,
            links: [
              { rel: 'status', href: `/api/realtime/flow/${RETURN_FLOW_ID}` },
              { rel: 'stream', href: '/api/realtime/stream' },
            ],
          },
        },
        { status: 202 },
      );
    },
  ),
  http.get(`${APP_URL}/api/order/product-return/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-return' },
      data: { actions: ['read'], useCases: [] },
    }),
  ),
];

export const RETURN_REQUEST_ID = 'return-request-1';
export const DECLINED_REQUEST_ID = 'return-request-2';

/** Every decision the return-request screen sent in this run, with its body. */
export const returnDecisions: {
  requestId: string;
  verb: 'accept' | 'decline';
  body: unknown;
}[] = [];

const requestOf = (id: string, number: string) => ({
  id,
  orderId: FULFILLED_ORDER_ID,
  orderNumber: number,
  vendorId: 'e2e-organization',
  groupId: 'group-3',
  lines: [{ itemIndex: 0, name: 'Aurora Desk Lamp', quantity: 1 }],
  reason: 'damaged',
  note: 'La pantalla llegó rota',
  status: 'requested',
  requestedAt: '2026-11-04T10:00:00.000Z',
  version: 1,
});

/** Two open requests a buyer made from their receipt (ADR 0090). */
const returnRequests = entityBackendHandlers(ReturnRequest, {
  baseUrl: `${ORDER_SERVICE_URL}/return-request`,
  seed: [
    requestOf(RETURN_REQUEST_ID, '7KQ4-RTRN'),
    requestOf(DECLINED_REQUEST_ID, '7KQ4-DCLN'),
  ],
});

/**
 * The vendor's two decisions, answered as order-service does (ADR 0090 §3):
 * `accept` starts the return and answers `202` with it to follow; `decline`
 * answers the request as it now stands.
 */
const returnRequestHandlers = [
  http.get(`${APP_URL}/api/order/return-request/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'return-request' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(ReturnRequest),
      },
    }),
  ),
  http.post(
    `${ORDER_SERVICE_URL}/return-request/:id/accept`,
    async ({ params, request }) => {
      returnDecisions.push({
        requestId: String(params['id']),
        verb: 'accept',
        body: await request.json().catch(() => undefined),
      });
      return HttpResponse.json(
        {
          meta: { type: 'flowAccepted', entity: 'return-request' },
          data: {
            flowId: RETURN_FLOW_ID,
            links: [
              { rel: 'status', href: `/api/realtime/flow/${RETURN_FLOW_ID}` },
              { rel: 'stream', href: '/api/realtime/stream' },
            ],
          },
        },
        { status: 202 },
      );
    },
  ),
  http.post(
    `${ORDER_SERVICE_URL}/return-request/:id/decline`,
    async ({ params, request }) => {
      const body = await request.json().catch(() => undefined);
      returnDecisions.push({
        requestId: String(params['id']),
        verb: 'decline',
        body,
      });
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'return-request' },
        data: {
          ...requestOf(String(params['id']), '7KQ4-DCLN'),
          status: 'declined',
          declineReason: (body as { reason?: string } | undefined)?.reason,
          decidedAt: '2026-11-05T10:00:00.000Z',
          version: 2,
        },
      });
    },
  ),
];

/** Every adjustment the order screen proposed in this run, with its body. */
export const adjustmentsAsked: { orderId: string; body: unknown }[] = [];

/**
 * The staff `adjust-lines` verb, answered as order-service does (ADR 0092):
 * the order as it stands, its adjustment proposed and waiting for the buyer.
 */
const adjustmentHandlers = [
  http.post(
    `${ORDER_SERVICE_URL}/product-order/:id/adjust-lines`,
    async ({ params, request }) => {
      const body = await request.json().catch(() => undefined);
      adjustmentsAsked.push({ orderId: String(params['id']), body });
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-order' },
        data: {
          id: String(params['id']),
          status: 'awaiting-payment',
          adjustmentStatus: 'proposed',
        },
      });
    },
  ),
];

/** The cancellation every mocked cancel starts, and a spec settles. */
export const CANCEL_FLOW_ID = 'cancel-flow-1';

/** Every cancel the order screen asked for in this run. */
export const cancels: string[] = [];

/**
 * The staff `cancel` verb, answered as order-service does since #487: `202`
 * with the cancellation to follow, whose outcome the push stream brings.
 */
const cancelHandlers = [
  http.post(`${ORDER_SERVICE_URL}/product-order/:id/cancel`, ({ params }) => {
    cancels.push(String(params['id']));
    return HttpResponse.json(
      {
        meta: { type: 'flowAccepted', entity: 'product-order' },
        data: {
          flowId: CANCEL_FLOW_ID,
          links: [
            { rel: 'status', href: `/api/realtime/flow/${CANCEL_FLOW_ID}` },
            { rel: 'stream', href: '/api/realtime/stream' },
          ],
        },
      },
      { status: 202 },
    );
  }),
];

/**
 * A shipment awaiting dispatch — the one the dispatch journey hands over.
 *
 * The ids, and their orders', are short and distinct because a shipment has no
 * name of its own: since entifix 0.22.3 its row opens by its order, named by
 * noun and short id (#594) — the first eight characters of a longer one — and
 * four ids sharing a prefix would all read as the same shipment.
 */
export const AWAITING_SHIPMENT_ID = 'ship-a1';
/** A second shipment awaiting dispatch, for a selection of two. */
export const AWAITING_SHIPMENT_2_ID = 'ship-a2';
/** A shipment already on its way, which the worklist must not open on. */
export const DISPATCHED_SHIPMENT_ID = 'ship-d1';
/** A parcel the buyer refused, which only a return moves on from. */
export const REFUSED_SHIPMENT_ID = 'ship-r1';

const shipment = (
  id: string,
  orderId: string,
  orderNumber: string,
  status: string,
  paymentMethod = 'cod',
) => ({
  id,
  orderId,
  orderNumber,
  groupId: 'group-1',
  flowId: 'checkout-flow-1',
  paymentMethod,
  amountDue: 50,
  currency: 'GTQ',
  // What every shipment carries from its order: the seller's tax regime.
  taxRegime: 'general',
  destination: [
    {
      name: 'Ana López',
      phone: '+50255550123',
      // INE codes, as the checkout stores them: Mixco, Guatemala.
      departamento: '01',
      municipio: '0108',
      addressLine: '4a calle 5-10',
    },
  ],
  lines: [
    {
      offeringId: 'product-offering-1',
      name: 'Aurora Desk Lamp',
      unit: 'UN',
      quantity: 2,
    },
  ],
  status,
});

/** What names each shipment: its order's number (ADR 0076 §5). */
export const AWAITING_SHIPMENT_NUMBER = 'A1A1-0001';
export const AWAITING_SHIPMENT_2_NUMBER = 'A2A2-0002';

/** A return a courier collects from the buyer (ADR 0090 §4). */
export const PICKUP_SHIPMENT_ID = 'shipping-order-pickup';
export const PICKUP_SHIPMENT_NUMBER = 'P1P1-0005';

/**
 * The shipments a seeded vendor holds: two awaiting — one cash on delivery,
 * one paid by card — one out, one refused, and a return a courier collects.
 */
export const shipmentSeed = () => [
  shipment(
    AWAITING_SHIPMENT_ID,
    'ord-a1',
    AWAITING_SHIPMENT_NUMBER,
    'awaiting-dispatch',
  ),
  shipment(
    AWAITING_SHIPMENT_2_ID,
    'ord-a2',
    AWAITING_SHIPMENT_2_NUMBER,
    'awaiting-dispatch',
    'card',
  ),
  shipment(DISPATCHED_SHIPMENT_ID, 'ord-d1', 'D1D1-0003', 'dispatched'),
  shipment(REFUSED_SHIPMENT_ID, 'ord-r1', 'R1R1-0004', 'refused'),
  // A return a courier collects from the buyer (ADR 0090 §4).
  {
    ...shipment(
      PICKUP_SHIPMENT_ID,
      'ord-p1',
      PICKUP_SHIPMENT_NUMBER,
      'awaiting-pickup',
    ),
    direction: 'return',
    returnId: 'product-return-1',
    amountDue: 0,
  },
];

const shippingOrders = entityBackendHandlers(ShippingOrder, {
  baseUrl: `${FULFILMENT_SERVICE_URL}/shipping-order`,
  seed: shipmentSeed(),
});

export const shippingOrderBackend = shippingOrders.backend;

/** Moves one stored shipment, as fulfilment-service's conditional write does. */
export const moveShipment = (id: string, status: string) =>
  shippingOrders.backend.seed(
    shippingOrders.backend
      .rows()
      .map(row => (row['id'] === id ? { ...row, status } : row)),
  );

/** The fulfilment screens' affordance document, on the app's own proxy path. */
const fulfilmentMetadataHandlers = [
  http.get(`${APP_URL}/api/fulfilment/shipping-order/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'shipping-order' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(ShippingOrder),
      },
    }),
  ),
];

/** The delivery flow every mocked dispatch starts, and a spec settles. */
export const DELIVERY_FLOW_ID = 'delivery-flow-1';

/** Every dispatch the worklist asked for in this run. */
export const dispatches: string[] = [];

/**
 * The vendor's verbs, answered as fulfilment-service does: `dispatch` moves
 * nothing and answers `202` with the delivery flow to follow (its pivot is the
 * flow's dispatch step), while a courier's report is a plain move answering the
 * record as it now stands.
 */
const standingOf = (id: string) =>
  shippingOrders.backend.rows().find(r => r['id'] === id)?.['status'];

/** The service's refusal of a move the shipment's status does not allow. */
const notTransitionable = (
  id: string,
  transition: 'dispatch' | 'record-delivery',
) =>
  HttpResponse.json(
    problemOf(
      new ShippingOrderNotTransitionable({
        shippingOrderId: id,
        standing: String(standingOf(id)),
        transition,
      }),
    ),
    {
      status: 409,
      headers: { 'content-type': 'application/problem+json' },
    },
  );

const shippingVerbHandlers = [
  // Over a selection: one flow per shipment, each row answering its own
  // outcome — a shipment no longer awaiting dispatch is that row's refusal.
  http.post(
    `${FULFILMENT_SERVICE_URL}/shipping-order/dispatch`,
    async ({ request }) => {
      const { selection } = (await request.json()) as {
        selection: { ids: string[] };
      };
      return HttpResponse.json(
        {
          meta: { type: 'bulkOutcome', entity: 'shipping-order' },
          data: selection.ids.map(id => {
            if (standingOf(id) !== 'awaiting-dispatch') {
              return { id, ok: false, code: 'shippingOrderNotTransitionable' };
            }
            dispatches.push(id);
            return { id, ok: true };
          }),
        },
        { status: 202 },
      );
    },
  ),
  http.post(
    `${FULFILMENT_SERVICE_URL}/shipping-order/:id/dispatch`,
    ({ params }) => {
      const id = String(params['id']);
      // Checked before the flow starts, as `dispatchShipment` does.
      if (standingOf(id) !== 'awaiting-dispatch') {
        return notTransitionable(id, 'dispatch');
      }
      dispatches.push(id);
      return HttpResponse.json(
        {
          meta: { type: 'flowAccepted', entity: 'shipping-order' },
          data: {
            flowId: DELIVERY_FLOW_ID,
            links: [
              { rel: 'status', href: `/api/realtime/flow/${DELIVERY_FLOW_ID}` },
              { rel: 'stream', href: '/api/realtime/stream' },
            ],
          },
        },
        { status: 202 },
      );
    },
  ),
  http.post(
    `${FULFILMENT_SERVICE_URL}/shipping-order/:id/record-pickup`,
    ({ params }) => {
      const id = String(params['id']);
      moveShipment(id, 'picked-up');
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'shipping-order' },
        data: shippingOrders.backend.rows().find(r => r['id'] === id),
      });
    },
  ),
  http.post(
    `${FULFILMENT_SERVICE_URL}/shipping-order/:id/record-delivery`,
    ({ params }) => {
      const id = String(params['id']);
      // The conditional write: delivery is recorded only on a dispatched parcel.
      if (standingOf(id) !== 'dispatched') {
        return notTransitionable(id, 'record-delivery');
      }
      moveShipment(id, 'delivered');
      const row = shippingOrders.backend.rows().find(r => r['id'] === id);
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'shipping-order' },
        data: row,
      });
    },
  ),
];

const publishedOfferings = entityBackendHandlers(PublishedOffering, {
  baseUrl: `${REFERENCE_SERVICE_URL}/published-offering`,
  seed: publishedOfferingSeed,
});

/** Every sale the till rang up in this run, as the proxy received it. */
export const ringUps: Array<{
  readonly url: string;
  readonly idempotencyKey: string | null;
  readonly body: unknown;
}> = [];

/** The checkout every mocked till sale starts, and a spec settles. */
export const TILL_FLOW_ID = 'till-flow-1';

/**
 * The till's write, the channel's derived `sell` verb, on the app's own
 * proxy path. It answers as sales-service does: `202` with the checkout to
 * follow, whose outcome the push stream brings (ADR 0073). Whether a sale
 * happens is the live journey's question; this one is which endpoint the
 * till reaches, what it sends, and that it waits on the flow.
 */
const sellHandlers = [
  http.post(
    `${APP_URL}/api/sales/sales-channel/:id/sell`,
    async ({ request }) => {
      ringUps.push({
        url: new URL(request.url).pathname,
        idempotencyKey: request.headers.get('idempotency-key'),
        body: await request.json(),
      });
      return HttpResponse.json(
        {
          meta: { type: 'flowAccepted', entity: 'counter-sale' },
          data: {
            flowId: TILL_FLOW_ID,
            links: [
              { rel: 'status', href: `/api/realtime/flow/${TILL_FLOW_ID}` },
              { rel: 'stream', href: '/api/realtime/stream' },
            ],
          },
        },
        { status: 202 },
      );
    },
  ),
];

/**
 * Two draft offerings, one priced and one not: the pair a bulk publish needs
 * to show it reports each row on its own.
 */
/** The offerings the other seeds reference by id, with their names. */
export const OFFERING_NAMES = [
  ['product-offering-1', 'Taza de cerámica'],
  ['product-offering-2', 'Jarra de barro'],
  ['product-offering-3', 'Plato de pared'],
  ['product-offering-4', 'Cuenco pintado'],
] as const;

/**
 * The sellers' names, from marketplace-service's projection: what every
 * `vendorId` on a back-office list reads as (ADR 0061).
 */
export const VENDOR_NAME = 'Cerámica Demo';
/**
 * The operator's holds (ADR 0099): none in the mock, so a vendor's offering
 * page shows its review region empty rather than failing to read it.
 */
const offeringHolds = entityBackendHandlers(OfferingHold, {
  baseUrl: `${REFERENCE_SERVICE_URL}/offering-hold`,
  seed: [],
});

const publishedVendors = entityBackendHandlers(PublishedVendor, {
  baseUrl: `${REFERENCE_SERVICE_URL}/published-vendor`,
  seed: [{ id: 'e2e-organization', displayName: VENDOR_NAME }],
});

const offerings = entityBackendHandlers(ProductOffering, {
  baseUrl: `${SERVICE_URL}/product-offering`,
  seed: [
    {
      id: 'offering-priced',
      name: 'Taza esmaltada',
      specificationId: 'product-1',
      status: 'draft',
    },
    {
      id: 'offering-unpriced',
      name: 'Plato hondo',
      specificationId: 'product-1',
      status: 'draft',
    },
    // The offerings stock, shipments and the till point at, so every list
    // that holds an `offeringId` names it (entifix 0030).
    ...OFFERING_NAMES.map(([id, name]) => ({
      id,
      name,
      specificationId: 'product-1',
      status: 'published',
    })),
  ],
});

/** A 1×1 transparent PNG, for every seeded picture. */
const PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  ),
  character => character.charCodeAt(0),
);
const mediaHandlers = [
  http.get('https://media.example.test/*', () =>
    HttpResponse.arrayBuffer(PIXEL.buffer, {
      headers: { 'content-type': 'image/png' },
    }),
  ),
];

/**
 * The offerings' prices, beside them in the catalog slice: one priced
 * offering, so the offering list's price column has a value and a `—` (#558).
 */
export const OFFERING_PRICE_URL = `${SERVICE_URL}/product-offering-price`;
const offeringPrices = entityBackendHandlers(ProductOfferingPrice, {
  baseUrl: OFFERING_PRICE_URL,
  seed: [
    {
      id: 'price-1',
      offeringId: 'product-offering-1',
      amount: 4500,
      currency: 'GTQ',
    },
  ],
});

/**
 * The offering screen's affordance document, with the verbs the entity really
 * declares — `publish` and `unpublish`, on a record and over a selection — so
 * the bulk bar renders what the service would offer.
 */
const offeringMetadataHandlers = [
  http.get(`${APP_URL}/api/admin/product-offering/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-offering' },
      data: {
        actions: ['read', 'write', 'delete'],
        useCases: describeEntityUseCases(ProductOffering),
      },
    }),
  ),
];

/**
 * A bulk publish, answered as the service does: per row, the unpriced
 * offering refused with the code the toast translates.
 */
const bulkPublishHandlers = [
  http.post(`${SERVICE_URL}/product-offering/publish`, () =>
    HttpResponse.json({
      meta: { type: 'bulkOutcome', entity: 'product-offering' },
      data: [
        { id: 'offering-priced', ok: true },
        { id: 'offering-unpriced', ok: false, code: 'offeringHasNoPrice' },
      ],
    }),
  ),
];

/**
 * `draw-on-stock` as the service answers it (ADR 0082 §7): the record at its
 * new revision, drawing on the base. Anything but the body the stock-source
 * form sends for a box of twelve plates is refused, so a form that dropped
 * the base or the factor fails the journey.
 */
/**
 * `set-suggestions` (ADR 0087): the mock takes only the plate beside the cup,
 * so the spec proves the form sends the id it picked.
 */
/**
 * What buyers bought together (ADR 0087): nothing learned in the mock, so a
 * till chip comes from the vendor's own suggestion alone.
 */
const purchaseAffinityHandlers = [
  http.get(`${REFERENCE_SERVICE_URL}/purchase-affinity/:id`, () =>
    HttpResponse.json({ items: [] }),
  ),
];

/** Every `set-characteristic-values` an offering's form sent in this run. */
export const characteristicValueWrites: Array<{ id: string; body: unknown }> =
  [];

/**
 * `set-characteristic-values` (ADR 0014): the offering at its next revision,
 * holding what was stated. The spec reads the body the form sent.
 */
const setCharacteristicValuesHandlers = [
  http.post(
    `${SERVICE_URL}/product-offering/:id/set-characteristic-values`,
    async ({ params, request }) => {
      const id = String(params['id']);
      const body = (await request.json().catch(() => undefined)) as
        { readonly values?: ReadonlyArray<{ value: string }> } | undefined;
      characteristicValueWrites.push({ id, body });
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-offering' },
        data: {
          id,
          name: 'Taza esmaltada',
          specificationId: 'product-1',
          status: 'draft',
          characteristicValues: (body?.values ?? []).filter(
            ({ value }) => value !== '',
          ),
          revision: 1,
        },
      });
    },
  ),
];

const setSuggestionsHandlers = [
  http.post(
    `${SERVICE_URL}/product-offering/:id/set-suggestions`,
    async ({ params, request }) => {
      const body = (await request.json().catch(() => undefined)) as
        { readonly offeringIds?: unknown } | undefined;
      const ids = body?.offeringIds;
      if (!Array.isArray(ids) || ids.join(',') !== 'offering-unpriced')
        return HttpResponse.json(
          problemOf(
            new InvalidBody({
              reason: 'set-suggestions names the plate beside the cup',
            }),
          ),
          {
            status: 400,
            headers: { 'content-type': 'application/problem+json' },
          },
        );
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-offering' },
        data: {
          id: String(params['id']),
          name: 'Taza esmaltada',
          specificationId: 'product-1',
          status: 'draft',
          saleUnit: 'UN',
          quantityStep: 1,
          quantityMinimum: 1,
          suggestedOfferingIds: ['offering-unpriced'],
          revision: 1,
        },
      });
    },
  ),
];

const drawOnStockHandlers = [
  http.post(
    `${SERVICE_URL}/product-offering/:id/draw-on-stock`,
    async ({ params, request }) => {
      const body = (await request.json().catch(() => undefined)) as
        | { readonly stockOfferingId?: unknown; readonly stockFactor?: unknown }
        | undefined;
      if (
        body?.stockOfferingId !== 'offering-unpriced' ||
        body.stockFactor !== 12
      )
        return HttpResponse.json(
          problemOf(
            new InvalidBody({
              reason: 'draw-on-stock names the base and the factor',
            }),
          ),
          {
            status: 400,
            headers: { 'content-type': 'application/problem+json' },
          },
        );
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-offering' },
        data: {
          id: String(params['id']),
          name: 'Taza esmaltada',
          specificationId: 'product-1',
          status: 'draft',
          saleUnit: 'UN',
          quantityStep: 1,
          quantityMinimum: 1,
          stockOfferingId: 'offering-unpriced',
          stockFactor: 12,
          revision: 1,
        },
      });
    },
  ),
];

/**
 * `set-sale-unit` as the service answers it (ADR 0082 §3): the record at its
 * new revision, step and minimum reset to one whole metre. Anything but the
 * body the unit form sends is refused, so a button that posted nothing — what
 * entifix drew before #315 — fails the journey instead of passing it.
 */
const setSaleUnitHandlers = [
  http.post(
    `${SERVICE_URL}/product-offering/:id/set-sale-unit`,
    async ({ params, request }) => {
      const body = (await request.json().catch(() => undefined)) as
        { readonly saleUnit?: unknown } | undefined;
      if (body?.saleUnit !== 'M')
        return HttpResponse.json(
          problemOf(
            new InvalidBody({ reason: 'set-sale-unit names the unit it sets' }),
          ),
          {
            status: 400,
            headers: { 'content-type': 'application/problem+json' },
          },
        );
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-offering' },
        data: {
          id: String(params['id']),
          name: 'Taza esmaltada',
          specificationId: 'product-1',
          status: 'draft',
          saleUnit: 'M',
          quantityStep: 1000,
          quantityMinimum: 1000,
          revision: 1,
        },
      });
    },
  ),
];

/**
 * The price screen's affordance document, with the verb the entity declares —
 * `set-price-tiers` — so its button renders as the service would offer it.
 */
/** What each catalog import did, read-only (ADR 0084). */
const catalogImports = entityBackendHandlers(CatalogImport, {
  baseUrl: CATALOG_IMPORT_URL,
  seed: catalogImportSeed,
});

/**
 * The import's affordance document: it is read, and written only by its verb,
 * which its wizard opens — so no Save, no Delete and no "New".
 */
const catalogImportMetadataHandlers = [
  http.get(`${APP_URL}/api/admin/catalog-import/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'catalog-import' },
      data: { actions: ['read'], useCases: [] },
    }),
  ),
];

/**
 * The import verb as the service answers it: the record, under the request's
 * key, every row written. A spec that needs to see the body overrides it.
 */
const catalogImportVerbHandlers = [
  http.post(CATALOG_IMPORT_VERB_URL, async ({ request }) => {
    const body = (await request.json()) as {
      fileName: string;
      mode: string;
      rows: unknown[];
    };
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'catalog-import' },
      data: {
        ...catalogImportSeed[0],
        fileName: body.fileName,
        mode: body.mode,
        status: 'completed',
        rowCount: body.rows.length,
        createdCount: body.rows.length,
        rejectedCount: 0,
        rejections: undefined,
      },
    });
  }),
];

const priceMetadataHandlers = [
  http.get(`${APP_URL}/api/admin/product-offering-price/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-offering-price' },
      data: {
        actions: ['read', 'write', 'delete'],
        useCases: describeEntityUseCases(ProductOfferingPrice),
      },
    }),
  ),
];

/**
 * `set-price-tiers` as the service answers it (ADR 0082 §8): the price with
 * its tiers at its next revision, or `priceTiersInvalid` for a tier no
 * cheaper than Q45.00 — the seeded price — so the form's refusal shows.
 */
const setPriceTiersHandlers = [
  http.post(
    `${SERVICE_URL}/product-offering-price/:id/set-price-tiers`,
    async ({ params, request }) => {
      const body = (await request.json().catch(() => undefined)) as
        | { readonly tiers?: readonly { from: number; amount: number }[] }
        | undefined;
      const tiers = body?.tiers ?? [];
      const dear = tiers.findIndex(tier => !(tier.amount < 4500));
      if (tiers.length === 0 || dear !== -1)
        return HttpResponse.json(
          problemOf(
            new PriceTiersInvalid({
              index: Math.max(dear, 0),
              problem: 'notCheaper',
            }),
          ),
          {
            status: 400,
            headers: { 'content-type': 'application/problem+json' },
          },
        );
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-offering-price' },
        data: {
          id: String(params['id']),
          offeringId: 'product-offering-1',
          amount: 4500,
          currency: 'GTQ',
          pricePer: 1,
          tiers,
          revision: 1,
        },
      });
    },
  ),
];

/** The mock channel store, for reseeding or for breaking on purpose. */
export const salesChannelBackend = salesChannels.backend;

/** The mock settlement stores, for emptying or reseeding. */
export const agreementBackend = agreements.backend;
export const commissionEntryBackend = commissionEntries.backend;
export const settlementRunBackend = settlementRuns.backend;
export const vendorPayoutBackend = vendorPayouts.backend;

/** The mock stock store, for reseeding or for breaking on purpose. */
export const stockItemBackend = stockItems.backend;
export const offeringPriceBackend = offeringPrices.backend;
export const stockMovementBackend = stockMovements.backend;

/** The mock catalog, for reseeding or for breaking on purpose. */
export const catalogBackend = backend;
export const categoryBackend = categories.backend;
export const productBackend = products.backend;

/**
 * The brand screen's affordance document, on the app's own
 * `/api/marketplace/...` proxy path, with the verbs the entity declares —
 * `retire` and its inverse `restore`, over a selection.
 */
const brandMetadataHandlers = [
  http.get(`${APP_URL}/api/marketplace/product-brand/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-brand' },
      data: {
        actions: ['read', 'write'],
        useCases: describeEntityUseCases(ProductBrand),
      },
    }),
  ),
  // The dictionary's screen reads the same document shape (ADR 0014).
  http.get(`${APP_URL}/api/marketplace/dictionary-term/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'dictionary-term' },
      data: {
        actions: ['read', 'write', 'delete'],
        useCases: describeEntityUseCases(DictionaryTerm),
      },
    }),
  ),
  // The device models' screen reads the same document shape (plan 1.17).
  http.get(`${APP_URL}/api/marketplace/device-model/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'device-model' },
      data: {
        actions: ['read', 'write'],
        useCases: describeEntityUseCases(DeviceModel),
      },
    }),
  ),
];

/** Every `set-characteristics` the designer sent in this run. */
export const characteristicWrites: Array<{
  id: string;
  characteristics: unknown;
}> = [];

/** Every brand verb the list ran in this run, with the ids it ran over. */
export const brandVerbs: Array<{ verb: string; ids: string[] }> = [];

/**
 * `retire` and `restore` over a selection, answered as marketplace-service
 * does: each selected row moves, and the outcome is per row.
 */
const brandVerbHandlers = [
  http.post(`${BRAND_URL}/:verb`, async ({ params, request }) => {
    const verb = String(params['verb']);
    const { selection } = (await request.json()) as {
      selection: { mode: 'ids'; ids: string[] };
    };
    brandVerbs.push({ verb, ids: selection.ids });
    const status = verb === 'retire' ? 'retired' : 'active';
    backend.seed(
      backend
        .rows()
        .map(row =>
          selection.ids.includes(String(row['id'])) ? { ...row, status } : row,
        ),
    );
    return HttpResponse.json({
      meta: { type: 'bulkOutcome', entity: 'product-brand' },
      data: selection.ids.map(id => ({ id, ok: true })),
    });
  }), // The device models' verbs, the same shape over their own collection.
  http.post(`${DEVICE_MODEL_URL}/:verb`, async ({ params, request }) => {
    const { selection } = (await request.json()) as {
      selection: { mode: 'ids'; ids: string[] };
    };
    const status = params['verb'] === 'retire' ? 'retired' : 'active';
    deviceModels.backend.seed(
      deviceModels.backend
        .rows()
        .map(row =>
          selection.ids.includes(String(row['id'])) ? { ...row, status } : row,
        ),
    );
    return HttpResponse.json({
      meta: { type: 'bulkOutcome', entity: 'device-model' },
      data: selection.ids.map(id => ({ id, ok: true })),
    });
  }),
];

/**
 * A product's affordance document as the service serves it: its four lifecycle
 * verbs and the states a version is saved and deleted in, so a released one
 * renders read-only and offers a New version (ADR 0079, #767).
 */
const productMetadataHandlers = [
  http.get(`${APP_URL}/api/admin/product-specification/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'product-specification' },
      data: {
        actions: ['read', 'write', 'delete'],
        useCases: describeEntityUseCases(ProductSpecification),
        ...describeEntityStateRules(ProductSpecification),
      },
    }),
  ),
];

/** The id a version's `revise` writes the next one under. */
export const nextVersionId = (id: string) => `${id}-v2`;

/**
 * A version's `revise` and an update, answered as the service does: the next
 * version opens in design beside the released one, and an update reaches only
 * a version in design — anything else is refused `unavailableInState`, the
 * refusal the store writes.
 */
const productVersionHandlers = [
  // `set-characteristics` (ADR 0014): a version in design takes the rows the
  // designer sent; one released is refused as the store refuses it.
  http.post(
    `${PRODUCT_URL}/:id/set-characteristics`,
    async ({ params, request }) => {
      const id = String(params['id']);
      const rows = products.backend.rows();
      const stored = rows.find(row => row['id'] === id);
      if (stored === undefined) return new HttpResponse(null, { status: 404 });
      const body = (await request.json().catch(() => ({}))) as {
        readonly characteristics?: unknown;
      };
      characteristicWrites.push({ id, characteristics: body.characteristics });
      const next = {
        ...stored,
        characteristics: body.characteristics,
        revision: Number(stored['revision'] ?? 0) + 1,
      };
      products.backend.seed(rows.map(row => (row['id'] === id ? next : row)));
      return HttpResponse.json({
        meta: { type: 'entity', entity: 'product-specification' },
        data: next,
      });
    },
  ),
  http.post(`${PRODUCT_URL}/:id/revise`, ({ params }) => {
    const id = String(params['id']);
    const rows = products.backend.rows();
    const stored = rows.find(row => row['id'] === id);
    if (stored === undefined) return new HttpResponse(null, { status: 404 });
    const next = {
      ...stored,
      id: nextVersionId(id),
      version: Number(stored['version']) + 1,
      lifecycleStatus: 'in-design',
      // A new record at its first revision, as the store writes it: without
      // one, a writer reads the next save as a create.
      revision: 1,
    };
    products.backend.seed([...rows, next]);
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'product-specification' },
      data: next,
    });
  }),
  http.put(`${PRODUCT_URL}/:id`, async ({ params, request }) => {
    const id = String(params['id']);
    const rows = products.backend.rows();
    const stored = rows.find(row => row['id'] === id);
    if (stored === undefined) return new HttpResponse(null, { status: 404 });
    if (stored['lifecycleStatus'] !== 'in-design')
      return HttpResponse.json(
        problemOf(
          new UnavailableInState({
            entity: 'product-specification',
            member: 'lifecycleStatus',
            state: String(stored['lifecycleStatus']),
            allowed: ['in-design'],
          }),
        ),
        {
          status: 409,
          headers: { 'content-type': 'application/problem+json' },
        },
      );
    const body = (await request.json()) as { data: Record<string, unknown> };
    const saved = {
      ...body.data,
      id,
      lifecycleStatus: stored['lifecycleStatus'],
      revision: Number(stored['revision'] ?? 1) + 1,
    };
    products.backend.seed(rows.map(row => (row['id'] === id ? saved : row)));
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'product-specification' },
      data: saved,
    });
  }),
];

/**
 * A specification's create, answered as the service does: the record as
 * stored, under the code it drew.
 *
 * ⚠️ Hand-written rather than served by `entityBackendHandlers`, because that
 * backend is **read-only** — it exposes `list` and `get` and no write at all.
 */
const createHandlers = [
  http.post(PRODUCT_URL, async ({ request }) => {
    const body = (await request.json()) as {
      data: Record<string, unknown>;
    };
    return HttpResponse.json({
      meta: { type: 'entity', entity: 'product-specification' },
      data: { ...body.data, id: 'spec-created', code: 'product-901' },
    });
  }),
];

/**
 * Two stubs, not one: the entity endpoint AND the app's `/api/config`. The
 * browser adapter resolves its base URL through the latter before it can issue
 * any entity request, so stubbing only the entity endpoint leaves the page
 * stuck and the spec passing vacuously.
 */
/**
 * The push stream every signed-in page opens (ADR 0072), answered as an idle
 * stream: the opening frame and a long `retry:`, so a spec that is not about
 * push never sees a frame, and nothing reaches the edge, where nothing serves
 * `/api/realtime/*` under `mock`. A spec about push replaces it.
 */
export const STREAM_URL = `${APP_URL}/api/realtime/stream`;

export const idleStream = () =>
  new HttpResponse('retry: 60000\n: open\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });

/** Where a pending flow catches up from (ADR 0073); `404` means still pending. */
export const FLOW_STATUS_URL = `${APP_URL}/api/realtime/flow/:id`;

/** A few configuration rows, one of them secret, for the system screens. */
const configurations = entityBackendHandlers(Configuration, {
  baseUrl: `${CONFIG_SERVICE_URL}/configuration`,
  seed: [
    {
      id: 'configuration-1',
      service: 'stock-service',
      groupName: 'uri',
      key: 'stock-service-domain',
      value: 'http://localhost:3108/api',
      isSecret: false,
    },
    {
      id: 'configuration-2',
      service: 'transaction-service',
      groupName: 'participant',
      key: 'participant.stockToken',
      value: '',
      isSecret: true,
    },
    {
      id: 'configuration-3',
      service: 'payment-service',
      groupName: 'cod',
      key: 'cod.maxAmount',
      value: '150000',
      isSecret: false,
    },
  ],
});

/**
 * The signed-in user's sessions, as auth-service reports them through the
 * app's own `/api/auth/sessions` route — stubbed here, in the browser, so the
 * sessions screen renders without a server behind the route.
 */
const sessionHandlers = [
  http.get(`${APP_URL}/api/auth/sessions`, () =>
    HttpResponse.json({
      items: [
        {
          sessionId: 'e2e-session',
          createdAt: '2026-11-05T08:00:00.000Z',
          expiresAt: '2026-11-05T20:00:00.000Z',
          absoluteExpiresAt: '2026-11-12T08:00:00.000Z',
          current: true,
          device: {
            deviceId: 'device-1',
            browser: 'Chrome',
            os: 'macOS',
            type: 'desktop',
          },
        },
        {
          sessionId: 'session-2',
          createdAt: '2026-11-04T09:00:00.000Z',
          expiresAt: '2026-11-04T21:00:00.000Z',
          absoluteExpiresAt: '2026-11-11T09:00:00.000Z',
          current: false,
          device: null,
        },
      ],
    }),
  ),
];

/**
 * The auth affordance documents, served as auth-service serves them: the
 * verbs `UserIdentity` and `UserDevice` declare. The sessions screen reads
 * `sign-out-session` and `sign-out-others` from them, and the palette its
 * unbound verbs.
 */
const authMetadataHandlers = [
  http.get(`${APP_URL}/api/user-identity/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'user-identity' },
      data: {
        actions: ['read'],
        useCases: describeEntityUseCases(UserIdentity),
      },
    }),
  ),
  http.get(`${APP_URL}/api/user-device/$metadata`, () =>
    HttpResponse.json({
      meta: { type: 'entityMetadata', entity: 'user-device' },
      data: { actions: [], useCases: describeEntityUseCases(UserDevice) },
    }),
  ),
];

/** Every session verb this run sent, in order: `others` or the session's id. */
export const sessionVerbs: string[] = [];

const sessionVerbHandlers = [
  http.post(`${APP_URL}/api/user-device/:id/sign-out-session`, ({ params }) => {
    sessionVerbs.push(String(params['id']));
    return HttpResponse.json({ ok: true, signedOut: false });
  }),
  http.post(`${APP_URL}/api/auth/sessions`, () => {
    sessionVerbs.push('others');
    return HttpResponse.json({ ok: true });
  }),
];

/** The demo organization, the one membership the signed-in admin holds. */
export const DEMO_MEMBERSHIP = {
  organizationId: 'demo-organization',
  name: 'Demo Vendor',
  isDefault: true,
  current: true,
};

/** Every organization a switch asked for in this run. */
export const switches: string[] = [];

/**
 * One membership by default, so the top bar shows no switcher and every other
 * spec's screens stay as they were; a spec about switching answers two.
 */
const organizationHandlers = [
  http.get(`${APP_URL}/api/auth/memberships`, () =>
    HttpResponse.json({ items: [DEMO_MEMBERSHIP] }),
  ),
  http.post(`${APP_URL}/api/auth/active-organization`, async ({ request }) => {
    const { organizationId } = (await request.json()) as {
      organizationId: string;
    };
    switches.push(organizationId);
    return HttpResponse.json({ ok: true });
  }),
];

const realtimeHandlers = [
  http.get(STREAM_URL, idleStream),
  http.get(FLOW_STATUS_URL, () =>
    HttpResponse.json(
      { type: 'about:blank', code: 'notFound', status: 404 },
      { status: 404, headers: { 'content-type': 'application/problem+json' } },
    ),
  ),
];

const base = defineEntifixE2eTest({
  handlers: [
    configurationHandler(`${APP_URL}/api/config`, CONFIGURATION),
    ...handlers,
    ...brandMetadataHandlers,
    ...brandVerbHandlers,
    ...categories.handlers,
    ...deviceModels.handlers,
    ...dictionaryTerms.handlers,
    ...products.handlers,
    ...catalogImports.handlers,
    ...catalogImportMetadataHandlers,
    ...catalogImportVerbHandlers,
    ...stockItems.handlers,
    ...stockMovements.handlers,
    ...reservations.handlers,
    ...salesChannels.handlers,
    ...customers.handlers,
    ...customerHandlers,
    ...customerImports.handlers,
    ...customerImportVerbHandlers,
    ...customerPriceImportVerbHandlers,
    ...shopHandlers,
    ...organizations.handlers,
    ...agreements.handlers,
    ...commissionEntries.handlers,
    ...settlementRuns.handlers,
    ...vendorPayouts.handlers,
    ...settlementMetadataHandlers,
    ...balanceHandlers,
    ...stockMetadataHandlers,
    ...salesMetadataHandlers,
    ...publishedOfferings.handlers,
    ...publishedVendors.handlers,
    ...offeringHolds.handlers,
    ...offerings.handlers,
    ...offeringPrices.handlers,
    ...mediaHandlers,
    ...offeringMetadataHandlers,
    ...bulkPublishHandlers,
    ...setSaleUnitHandlers,
    ...drawOnStockHandlers,
    ...setSuggestionsHandlers,
    ...setCharacteristicValuesHandlers,
    ...purchaseAffinityHandlers,
    ...priceMetadataHandlers,
    ...setPriceTiersHandlers,
    ...sellHandlers,
    ...productOrders.handlers,
    ...orderMetadataHandlers,
    ...cancelHandlers,
    ...productReturns.handlers,
    ...returnHandlers,
    ...returnRequests.handlers,
    ...returnRequestHandlers,
    ...adjustmentHandlers,
    ...shippingOrders.handlers,
    ...fulfilmentMetadataHandlers,
    ...shippingVerbHandlers,
    ...createHandlers,
    ...productMetadataHandlers,
    ...productVersionHandlers,
    ...configurations.handlers,
    ...sessionHandlers,
    ...authMetadataHandlers,
    ...sessionVerbHandlers,
    ...organizationHandlers,
    ...realtimeHandlers,
  ],
  // The app serves its own documents, RSC payloads and dev-tooling endpoints;
  // only unstubbed *service* traffic should fail a test.
  passthroughOrigins: [APP_URL],
});

/**
 * Every catalog journey runs signed in, because the app is now gated: its
 * proxy bounces a request with no access cookie, and the sidebar renders
 * only what the caller's roles grant. The session is seeded on the context
 * before the first navigation — an `auto` fixture rather than a per-spec call,
 * so a new spec cannot forget it and get a redirect instead of a page.
 *
 * `admin` because these journeys both read and write the catalog.
 */
export const test = base.extend<{ session: void }>({
  session: [
    async ({ context }, use) => {
      // ⚠️ The entitlements matter as much as the roles, and only for the
      // stock section so far: its nav items are `entitled: true`, so ADR 0007's
      // second ceiling hides them from an organization not provisioned for the
      // domain — no error, no empty state, just no section. Mirrors what
      // auth-service seeds for the demo organization.
      await seedSession(context, {
        roles: ['admin'],
        entitlements: [
          'product-configuration-management',
          'stock-management',
          // Without it the Ventas sections are hidden from a vendor holding
          // every grant in the table — ADR 0007's second ceiling.
          'sales-management',
          // And the same for the settlement sections, in both tiers.
          'settlement-management',
          // And for the dispatch worklist.
          'shipping-order-management',
        ],
      });
      await use();
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';

/**
 * The record a list or picker shows for `text`, in whichever layout it is in.
 *
 * Since entifix 0.20.0 a table pivots to cards when its own container is
 * narrower than its columns need (entifix ADR 0027), so a wide list in the main
 * pane, and every picker in a dialog or a wizard step, may be cards at the
 * default viewport. Both layouts are rendered and CSS hides one, so a spec that
 * is not about the layout asks for the visible row or card holding the text.
 */
export const record = (scope: Page | Locator, text: string | RegExp) =>
  scope.locator(':is(tr, article):visible').filter({
    // The inner locator is matched inside each row or card, so it is built
    // from the page rather than chained under `scope`.
    has: ('goto' in scope ? scope : scope.page()).getByText(
      text,
      typeof text === 'string' ? { exact: true } : {},
    ),
  });
