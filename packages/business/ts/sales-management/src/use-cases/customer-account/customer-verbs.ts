import { permissionForUseCase } from '@entifix/authz';
import { EntityRepositoryFactoryTag } from '@entifix/business';
import {
  type EntityId,
  NotFound,
  StaleRevision,
  UnavailableInState,
  useCase,
} from '@entifix/core';
import { PublishedPriceReaderTag } from '@r10c/business-ts-catalog-contracts';
import { Effect, Schema } from 'effect';

import { Customer } from '../../entities/customer';
import {
  AccountCurrencyMismatch,
  CreditRefundExceedsCredit,
  CustomerPricesInvalid,
  CustomerRetired,
  InterestWaiverExceedsInterest,
} from '../../failures/sales-failures';
import { CustomerLedgerTag } from '../../ports/customer-ledger';
import {
  type CustomerPrice,
  CustomerPriceRow,
  CustomerPriceSchema,
  MAX_CUSTOMER_PRICES,
} from '../../values/customer-price';

/** What `set-prices` accepts: every price the list holds from now on. */
export const CustomerPricesPayload = Schema.Struct({
  prices: Schema.Array(CustomerPriceSchema),
  revision: Schema.optional(Schema.Int),
});
export type CustomerPricesPayload = typeof CustomerPricesPayload.Type;

/** What `set-credit-limit` accepts: the limit, and the account's currency. */
export const CreditLimitPayload = Schema.Struct({
  creditLimit: Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(0),
  ),
  currency: Schema.String.check(Schema.isBetweenLength(3, 3)),
});
export type CreditLimitPayload = typeof CreditLimitPayload.Type;

/** What `record-payment` accepts: how much, and what the cashier wrote. */
export const AccountPaymentPayload = Schema.Struct({
  amount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
  currency: Schema.String.check(Schema.isBetweenLength(3, 3)),
  reference: Schema.optional(Schema.String),
});
export type AccountPaymentPayload = typeof AccountPaymentPayload.Type;

const rowOf = (price: CustomerPrice) =>
  new CustomerPriceRow(price.offeringId, price.amount);

/**
 * Give a customer their own prices (ADR 0088 §2). **A verb rather than a
 * field the save writes**, because every row is checked against what the
 * vendor publishes: an offering nobody publishes, or another vendor's, has no
 * price to beat. Written at the revision the vendor read, so a save landing in
 * between answers `staleRevision` instead of being overwritten.
 */
@useCase({
  entity: Customer,
  key: 'set-prices',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.setPrices',
  payload: CustomerPricesPayload,
  availableWhen: { member: 'status', in: ['active'] },
  form: 'customer-prices',
  errors: [NotFound, CustomerPricesInvalid, UnavailableInState, StaleRevision],
})
export class SetCustomerPricesUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: CustomerPricesPayload;
  }) {
    return Effect.gen(function* () {
      const { prices } = input.payload;
      if (prices.length > MAX_CUSTOMER_PRICES)
        return yield* new CustomerPricesInvalid({ problem: 'tooMany' });
      const seen = new Set<string>();
      const published = yield* PublishedPriceReaderTag;
      for (const row of prices) {
        if (seen.has(row.offeringId))
          return yield* new CustomerPricesInvalid({
            problem: 'duplicate',
            offeringId: row.offeringId,
          });
        seen.add(row.offeringId);
        const price = yield* published.priceOf(row.offeringId);
        if (price === undefined)
          return yield* new CustomerPricesInvalid({
            problem: 'unpublished',
            offeringId: row.offeringId,
          });
        if (price.vendorId !== input.organizationId)
          return yield* new CustomerPricesInvalid({
            problem: 'notYours',
            offeringId: row.offeringId,
          });
      }
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, {
        organizationId: input.organizationId,
      });
      const customer = yield* customers.get<Customer>(input.id);
      customer.prices = prices.length === 0 ? undefined : prices.map(rowOf);
      if (input.payload.revision !== undefined)
        customer.revision = input.payload.revision;
      return yield* customers.save(customer, {
        expect: { member: 'status', in: ['active'] },
      });
    });
  }
}

/**
 * Say how much a customer may owe (ADR 0088 §3). A credit decision, so its
 * own permission, granted to the shop's administrator alone. It opens the
 * account the first time, in the currency it names.
 */
@useCase({
  entity: Customer,
  key: 'set-credit-limit',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.setCreditLimit',
  payload: CreditLimitPayload,
  // A retired customer takes no sale, so no account is opened for one.
  availableWhen: { member: 'status', in: ['active'] },
  form: 'credit-limit',
  errors: [NotFound, AccountCurrencyMismatch, CustomerRetired],
})
export class SetCreditLimitUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: CreditLimitPayload;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, {
        organizationId: input.organizationId,
      });
      const customer = yield* customers.get<Customer>(input.id);
      if (customer.status !== 'active')
        return yield* new CustomerRetired({ customerId: String(customer.id) });
      const ledger = yield* CustomerLedgerTag;
      return yield* ledger.setLimit(
        input.organizationId,
        String(customer.id),
        input.payload.creditLimit,
        input.payload.currency,
      );
    });
  }
}

/**
 * Take a payment on account at the counter (ADR 0088 §5). The cashier takes
 * it, so it is granted to every member; idempotent on the request's key, so a
 * till that retries records it once. A retired customer still pays what they
 * owe, and a payment past it is credit held for them (ADR 0089 §6).
 */
@useCase({
  entity: Customer,
  key: 'record-payment',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.recordPayment',
  payload: AccountPaymentPayload,
  form: 'account-payment',
  errors: [NotFound, AccountCurrencyMismatch],
})
export class RecordAccountPaymentUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: AccountPaymentPayload;
    readonly idempotencyKey: string | undefined;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, {
        organizationId: input.organizationId,
      });
      const customer = yield* customers.get<Customer>(input.id);
      const ledger = yield* CustomerLedgerTag;
      const outcome = yield* ledger.pay(
        input.organizationId,
        {
          customerId: String(customer.id),
          amount: input.payload.amount,
          currency: input.payload.currency,
          ...(input.payload.reference === undefined ||
          input.payload.reference.trim() === ''
            ? {}
            : { reference: input.payload.reference.trim() }),
        },
        input.idempotencyKey,
      );
      return outcome.movement;
    });
  }
}

/** What `refund-credit` accepts: the cash handed back, at most the credit. */
export const CreditRefundPayload = AccountPaymentPayload;
export type CreditRefundPayload = AccountPaymentPayload;

/**
 * Pay a customer's held credit back in cash (ADR 0089 §6): the cashier hands
 * it over, so every member may; never past what is held, and idempotent on
 * the request's key. A retired customer is still owed their credit.
 */
@useCase({
  entity: Customer,
  key: 'refund-credit',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.refundCredit',
  payload: CreditRefundPayload,
  form: 'credit-refund',
  errors: [NotFound, CreditRefundExceedsCredit, AccountCurrencyMismatch],
})
export class RefundCreditUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: CreditRefundPayload;
    readonly idempotencyKey: string | undefined;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, {
        organizationId: input.organizationId,
      });
      const customer = yield* customers.get<Customer>(input.id);
      const ledger = yield* CustomerLedgerTag;
      const outcome = yield* ledger.refundCredit(
        input.organizationId,
        {
          customerId: String(customer.id),
          amount: input.payload.amount,
          currency: input.payload.currency,
          ...(input.payload.reference === undefined ||
          input.payload.reference.trim() === ''
            ? {}
            : { reference: input.payload.reference.trim() }),
        },
        input.idempotencyKey,
      );
      return outcome.movement;
    });
  }
}

/** What `waive-interest` accepts: how much interest, and why. */
export const InterestWaiverPayload = AccountPaymentPayload;
export type InterestWaiverPayload = AccountPaymentPayload;

/**
 * Forgive interest a customer was charged (ADR 0091 §4): an
 * `interest-waiver` credit, never past the interest still open, idempotent on
 * the request's key. Granted to `admin` only, as `set-credit-limit` is: it
 * gives the vendor's money away.
 */
@useCase({
  entity: Customer,
  key: 'waive-interest',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.waiveInterest',
  payload: InterestWaiverPayload,
  form: 'interest-waiver',
  errors: [NotFound, InterestWaiverExceedsInterest, AccountCurrencyMismatch],
})
export class WaiveInterestUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: InterestWaiverPayload;
    readonly idempotencyKey: string | undefined;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const customers = yield* factory.for(Customer, {
        organizationId: input.organizationId,
      });
      const customer = yield* customers.get<Customer>(input.id);
      const ledger = yield* CustomerLedgerTag;
      const reference = input.payload.reference?.trim() ?? '';
      const outcome = yield* ledger.waiveInterest(
        input.organizationId,
        {
          customerId: String(customer.id),
          amount: input.payload.amount,
          currency: input.payload.currency,
          ...(reference === '' ? {} : { reference }),
        },
        input.idempotencyKey,
      );
      return outcome.movement;
    });
  }
}

/** The permissions these use cases derive. Import them; never retype a verb. */
export const SET_CUSTOMER_PRICES = permissionForUseCase(SetCustomerPricesUC);
export const SET_CREDIT_LIMIT = permissionForUseCase(SetCreditLimitUC);
export const RECORD_ACCOUNT_PAYMENT = permissionForUseCase(
  RecordAccountPaymentUC,
);
export const REFUND_CREDIT = permissionForUseCase(RefundCreditUC);
export const WAIVE_INTEREST = permissionForUseCase(WaiveInterestUC);
