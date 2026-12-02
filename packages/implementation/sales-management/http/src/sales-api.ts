import { permissionForEntity } from '@entifix/authz';
import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  IdempotencyKeyTag,
  OrganizationIdTag,
  verbEndpoint,
} from '@entifix/business';
import {
  defineEndpoint,
  DuplicateKey,
  entityKey,
  implement,
  Invalid,
  makeEntityEnvelope,
  makeEnvelope,
  NotFound,
  StaleRevision,
} from '@entifix/core';
import { InvalidBody } from '@r10c/business-ts-common';
import {
  AccountCurrencyMismatch,
  AccountMovement,
  type AccountPaymentPayload,
  chargeAccount,
  type CounterSalePayload,
  creditAccountForReturn,
  CreditLimitExceeded,
  type CreditLimitPayload,
  type CreditRefundPayload,
  Customer,
  CustomerAccount,
  CustomerImport,
  CustomerImportLimitTag,
  CustomerImportTooLarge,
  type CustomerPricesPayload,
  CustomerRetired,
  type ImportCustomersPayload,
  ImportCustomersUC,
  type InterestWaiverPayload,
  prepareCustomer,
  RecordAccountPaymentUC,
  RefundCreditUC,
  reverseAccountCharge,
  SalesChannel,
  SellAtChannelUC,
  sellAtCounter,
  type SendStatementPayload,
  SendStatementUC,
  SetCreditLimitUC,
  SetCustomerPricesUC,
  statementOf,
  validateSalesChannel,
  WaiveInterestUC,
} from '@r10c/business-ts-sales-management';
import { Effect, Option, Schema } from 'effect';

/** The organization guard always names one. */
const organizationOf = (context: EntityApiContext) =>
  context.organizationId as string;

/** The `Idempotency-Key` a write is claimed on, in its unit of work. */
const commandId = Effect.map(
  Effect.serviceOption(IdempotencyKeyTag),
  Option.getOrUndefined,
);

/**
 * sales-service's records: a vendor's channels, authored by a member of the
 * organization that owns them — a session bound to that organization is the
 * only credential any endpoint here accepts ([ADR 0024](../../../../../../docs/adr/0024-selling-through-a-vendors-own-channel.md)).
 *
 * ⚠️ **`sell` is a write this slice does not persist.** It starts the checkout
 * flow, which reserves stock, writes the order and captures the payment
 * through the slices that own those stores. Only once the use case has decided
 * the sale is the caller's to make does this process present the coordinator's
 * crossing token on their behalf ([ADR 0056](../../../../../../docs/adr/0056-the-counter-sale-is-the-checkout-saga.md)).
 * Its `Idempotency-Key` is the checkout start's, so a till that retries a sale
 * runs one flow: the coordinator's record is the one layer that claims it.
 */
export const salesChannelApi = defineEntityApi(
  SalesChannel,
  entityKey(SalesChannel, 'sales-channel'),
  {
    verbs: ['list', 'get', 'create', 'update', 'delete'],
    guard: { kind: 'organization' },
    prepare: validateSalesChannel,
    useCases: [
      // Answered `202` with the checkout to follow, never with its outcome.
      verbEndpoint(SellAtChannelUC, {
        idempotent: 'unit',
        accepted: true,
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.gen(function* () {
            const accepted = yield* sellAtCounter({
              // The organization guard always names one.
              organizationId: context.organizationId as string,
              channelId: request.params?.id as string,
              sale: request.payload as CounterSalePayload,
              idempotencyKey: yield* IdempotencyKeyTag,
            });
            return makeEnvelope('flowAccepted', 'counter-sale', accepted);
          }),
      }),
    ],
  },
);

/**
 * A customer's name, fiscal identity and contacts are authored like a
 * channel, behind the vendor's session. A customer is never deleted — every
 * order and movement written for them names them — so there is no `DELETE`;
 * one the vendor stops dealing with is saved `retired` (ADR 0088 §1).
 *
 * The verbs carry what a plain save must not: the price list, checked against
 * what the vendor publishes; the credit limit, a decision of its own; and a
 * payment on account, which moves the ledger rather than this record.
 */
export const customerApi = defineEntityApi(
  Customer,
  entityKey(Customer, 'customer'),
  {
    verbs: ['list', 'get', 'create', 'update'],
    guard: { kind: 'organization' },
    // Prices are set-prices' alone, and the fiscal identity is checked as a
    // sale checks it (ADR 0088 §2).
    prepare: (customer, context) =>
      prepareCustomer(customer, organizationOf(context)),
    useCases: [
      verbEndpoint(SetCustomerPricesUC, {
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.map(
            SetCustomerPricesUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: request.payload as CustomerPricesPayload,
            }),
            customer =>
              makeEntityEnvelope(
                Customer,
                customer,
                context.links.record(customer.id),
              ),
          ),
      }),
      verbEndpoint(SetCreditLimitUC, {
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.map(
            SetCreditLimitUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: request.payload as CreditLimitPayload,
            }),
            account => makeEntityEnvelope(CustomerAccount, account, []),
          ),
      }),
      // Idempotent on the till's key, so a retried payment is taken once.
      verbEndpoint(RecordAccountPaymentUC, {
        idempotent: 'unit',
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.gen(function* () {
            const movement = yield* RecordAccountPaymentUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: request.payload as AccountPaymentPayload,
              idempotencyKey: yield* commandId,
            });
            return makeEntityEnvelope(AccountMovement, movement, []);
          }),
      }),
      // Held credit paid back in cash (ADR 0089 §6), idempotent on the till's
      // key like a payment, so a retried refund hands the money over once.
      verbEndpoint(RefundCreditUC, {
        idempotent: 'unit',
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.gen(function* () {
            const movement = yield* RefundCreditUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: request.payload as CreditRefundPayload,
              idempotencyKey: yield* commandId,
            });
            return makeEntityEnvelope(AccountMovement, movement, []);
          }),
      }),
      // Interest forgiven (ADR 0091 §4), on the request's key like a payment.
      verbEndpoint(WaiveInterestUC, {
        idempotent: 'unit',
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.gen(function* () {
            const movement = yield* WaiveInterestUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: request.payload as InterestWaiverPayload,
              idempotencyKey: yield* commandId,
            });
            return makeEntityEnvelope(AccountMovement, movement, []);
          }),
      }),
      // A statement mailed to the address on file (ADR 0088 §9). Idempotent
      // at the edge: a double click under one key answers the first send's
      // answer rather than mailing twice.
      verbEndpoint(SendStatementUC, {
        idempotent: 'edge',
        handler: (request: EntityApiRequest, context: EntityApiContext) =>
          Effect.map(
            SendStatementUC.run({
              organizationId: organizationOf(context),
              id: request.params?.id as string,
              payload: (request.payload ?? {}) as SendStatementPayload,
              at: new Date(),
            }),
            customer =>
              makeEntityEnvelope(
                Customer,
                customer,
                context.links.record(customer.id),
              ),
          ),
      }),
    ],
  },
);

/**
 * What a customer owes, read-only: a balance moves by the ledger alone, never
 * by a save (ADR 0088 §3).
 */
export const customerAccountApi = defineEntityApi(
  CustomerAccount,
  entityKey(CustomerAccount, 'customer-account'),
  { verbs: ['list', 'get'], guard: { kind: 'organization' } },
);

/** The ledger's lines, read-only: a correction is a movement of its own. */
export const accountMovementApi = defineEntityApi(
  AccountMovement,
  entityKey(AccountMovement, 'account-movement'),
  { verbs: ['list', 'get'], guard: { kind: 'organization' } },
);

/**
 * `POST /api/customer-import/import` — a vendor's customers from a sheet the
 * browser already parsed (ADR 0088 §8). Answered with the import's record:
 * what was created or changed and which rows were refused, with their codes.
 *
 * The `Idempotency-Key` is the import's id and the root of every row's
 * claim, so a resubmitted sheet resumes rather than doubling a customer's
 * opening balance.
 */
const importCustomers = verbEndpoint(ImportCustomersUC, {
  idempotent: 'unit',
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.gen(function* () {
      const key = Option.getOrElse(
        yield* Effect.serviceOption(IdempotencyKeyTag),
        () => globalThis.crypto.randomUUID(),
      );
      const record = yield* ImportCustomersUC.run({
        organizationId: organizationOf(context),
        key,
        at: new Date(),
        maxRows: (yield* CustomerImportLimitTag).maxRows,
        payload: request.payload as ImportCustomersPayload,
      });
      return makeEntityEnvelope(
        CustomerImport,
        record,
        context.links.record(record.id),
      );
    }),
});

/**
 * A vendor's customer imports, read-only: the import verb writes every
 * record, and nothing edits or deletes one — it is the account of what a
 * sheet did.
 */
export const customerImportApi = defineEntityApi(
  CustomerImport,
  entityKey(CustomerImport, 'customer-import'),
  {
    verbs: ['list', 'get'],
    guard: { kind: 'organization' },
    errors: [CustomerImportTooLarge],
    useCases: [importCustomers],
  },
);

/** One line of a statement, as the screen reads it. */
const StatementLine = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  amount: Schema.Number,
  currency: Schema.String,
  orderNumber: Schema.optionalKey(Schema.String),
  reference: Schema.optionalKey(Schema.String),
  recordedAt: Schema.String,
});

const Aging = Schema.Struct({
  current: Schema.Number,
  days31to60: Schema.Number,
  days61to90: Schema.Number,
  over90: Schema.Number,
});

/**
 * `GET /api/customer/:id/statement` — the account, every movement and how
 * old the debt is, as of now: one read for the statement screen, behind the
 * vendor's session like every other read here.
 */
const statement = defineEndpoint({
  name: 'customer-statement',
  method: 'GET',
  path: '/api/customer/:id/statement',
  params: { id: Schema.String },
  success: Schema.Struct({
    customerId: Schema.String,
    balance: Schema.Number,
    creditLimit: Schema.Number,
    available: Schema.Number,
    currency: Schema.String,
    aging: Aging,
    // Past its due date by the customer's terms (ADR 0091 §2).
    overdue: Schema.Number,
    termDays: Schema.Number,
    interestOpen: Schema.Number,
    movements: Schema.Array(StatementLine),
    asOf: Schema.String,
  }),
  errors: [NotFound, Invalid, DuplicateKey, StaleRevision],
  guard: {
    kind: 'organization',
    permission: permissionForEntity(AccountMovement, 'read'),
  },
});

/**
 * `POST /api/customer-account/charge` — the checkout's `sales.charge-account`
 * step (ADR 0088 §4): a crossing token and **no session**, the vendor named in
 * `x-organization-id`, like stock's reservation. Within the limit or refused
 * `creditLimitExceeded`, claimed on the step's key.
 */
const charge = defineEndpoint({
  name: 'customer-account-charge',
  method: 'POST',
  path: '/api/customer-account/charge',
  payload: Schema.Struct({
    customerId: Schema.NonEmptyString,
    orderId: Schema.NonEmptyString,
    orderNumber: Schema.optionalKey(Schema.String),
    amount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
    currency: Schema.NonEmptyString,
  }),
  // The charge's movement id, which the flow binds as the payment's reference
  // and names again to reverse it.
  success: Schema.Struct({ id: Schema.String }),
  errors: [
    InvalidBody,
    NotFound,
    CreditLimitExceeded,
    CustomerRetired,
    AccountCurrencyMismatch,
    Invalid,
    DuplicateKey,
    StaleRevision,
  ],
  guard: {
    kind: 'crossing',
    permission: 'sales-management:customer-account:charge',
    organization: true,
  },
  idempotent: 'unit',
});

/**
 * `DELETE /api/customer-account/charge/:id` — the charge's compensation.
 * Answers `200` when there was nothing to reverse: a compensation is
 * delivered at least once, and one that errored on its second delivery would
 * strand a flow that had in fact been reversed.
 */
const reverse = defineEndpoint({
  name: 'customer-account-reverse-charge',
  method: 'DELETE',
  path: '/api/customer-account/charge/:id',
  params: { id: Schema.String },
  success: Schema.Struct({
    id: Schema.String,
    outcome: Schema.Literals(['reversed', 'not-charged']),
  }),
  errors: [Invalid, DuplicateKey, StaleRevision],
  guard: {
    kind: 'crossing',
    permission: 'sales-management:customer-account:reverse-charge',
    organization: true,
  },
  idempotent: 'edge',
});

/**
 * `POST /api/customer-account/credit` — the return flow's
 * `sales.credit-account` step (ADR 0089 §5): a crossing token and **no
 * session**, the vendor named in `x-organization-id`. After the return's
 * refund, so never refused for a limit; one credit per return.
 */
const credit = defineEndpoint({
  name: 'customer-account-credit',
  method: 'POST',
  path: '/api/customer-account/credit',
  payload: Schema.Struct({
    customerId: Schema.NonEmptyString,
    orderId: Schema.NonEmptyString,
    orderNumber: Schema.optionalKey(Schema.String),
    returnId: Schema.NonEmptyString,
    amount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
    currency: Schema.NonEmptyString,
  }),
  success: Schema.Struct({ id: Schema.String }),
  errors: [
    InvalidBody,
    NotFound,
    AccountCurrencyMismatch,
    Invalid,
    DuplicateKey,
    StaleRevision,
  ],
  guard: {
    kind: 'crossing',
    permission: 'sales-management:customer-account:credit',
    organization: true,
  },
  idempotent: 'unit',
});

/** The statement, and the routes the checkout and a return reach a customer's account by. */
export const customerAccountEndpoints = [
  implement(statement, ({ params }) =>
    Effect.gen(function* () {
      const organizationId = yield* OrganizationIdTag;
      const read = yield* statementOf(organizationId, params.id, new Date());
      return {
        customerId: read.customerId,
        balance: read.account?.balance ?? 0,
        creditLimit: read.account?.creditLimit ?? 0,
        available: read.account?.available ?? 0,
        currency: read.account?.currency ?? '',
        aging: read.aging,
        overdue: read.overdue,
        termDays: read.termDays,
        interestOpen: read.account?.interestOpen ?? 0,
        movements: read.movements.map(movement => ({
          id: String(movement.id),
          kind: movement.kind,
          amount: movement.amount,
          currency: movement.currency,
          ...(movement.orderNumber === undefined
            ? {}
            : { orderNumber: movement.orderNumber }),
          ...(movement.reference === undefined
            ? {}
            : { reference: movement.reference }),
          recordedAt: movement.recordedAt.toISOString(),
        })),
        asOf: read.asOf.toISOString(),
      };
    }),
  ),
  implement(charge, ({ payload }) =>
    Effect.gen(function* () {
      const movement = yield* chargeAccount(
        yield* OrganizationIdTag,
        {
          customerId: payload.customerId,
          orderId: payload.orderId,
          amount: payload.amount,
          currency: payload.currency,
          ...(payload.orderNumber === undefined
            ? {}
            : { orderNumber: payload.orderNumber }),
        },
        yield* commandId,
      );
      return { id: String(movement.id) };
    }),
  ),
  implement(credit, ({ payload }) =>
    Effect.gen(function* () {
      const movement = yield* creditAccountForReturn(
        yield* OrganizationIdTag,
        {
          customerId: payload.customerId,
          orderId: payload.orderId,
          returnId: payload.returnId,
          amount: payload.amount,
          currency: payload.currency,
          ...(payload.orderNumber === undefined
            ? {}
            : { orderNumber: payload.orderNumber }),
        },
        yield* commandId,
      );
      return { id: String(movement.id) };
    }),
  ),
  implement(reverse, ({ params }) =>
    Effect.map(
      Effect.flatMap(OrganizationIdTag, organizationId =>
        reverseAccountCharge(organizationId, params.id),
      ),
      outcome => ({ id: params.id, outcome }),
    ),
  ),
] as const;
