import { EntityRepositoryFactoryTag } from '@entifix/business';
import { type Invalid, NotFound, type TechnicalFailure } from '@entifix/core';
import { Effect, Option } from 'effect';

import type { AccountMovement } from '../../entities/account-movement';
import { Customer } from '../../entities/customer';
import type { CustomerAccount } from '../../entities/customer-account';
import { BuyerNotLinked } from '../../failures/buyer-link-failures';
import { CustomerRetired } from '../../failures/sales-failures';
import { BuyerLinksTag } from '../../ports/buyer-links';
import {
  type ChargeRequest,
  CustomerLedgerTag,
  type ReturnCreditRequest,
} from '../../ports/customer-ledger';
import { ReceivablesDialsTag, termDaysOf } from '../../ports/receivables-dials';
import { type Aging, agingOf, overdueOf } from '../../values/aging';

/** A customer of this organization, or `undefined` — never another's. */
export const customerOf = (organizationId: string, customerId: string) =>
  Effect.gen(function* () {
    const factory = yield* EntityRepositoryFactoryTag;
    const customers = yield* factory.for(Customer, { organizationId });
    return yield* customers.get<Customer>(customerId).pipe(
      Effect.map(Option.some),
      Effect.catch(failure =>
        failure instanceof NotFound
          ? Effect.succeed(Option.none<Customer>())
          : // A tenant read is refused only for an organization the resolver
            // does not know, or fails as the store does.
            Effect.fail(failure as Invalid | TechnicalFailure),
      ),
    );
  }).pipe(Effect.map(Option.getOrUndefined));

/**
 * Charge a sale on account, as the checkout flow's `sales.charge-account`
 * dispatches it — before the commit point, so a refusal undoes the sale
 * (ADR 0088 §4). The customer is checked **here**, where the vendor's store
 * is: the coordinator cannot read it, and the till's word is not proof.
 */
export const chargeAccount = (
  organizationId: string,
  request: ChargeRequest,
  commandId: string | undefined,
) =>
  Effect.gen(function* () {
    const customer = yield* customerOf(organizationId, request.customerId);
    if (customer === undefined)
      return yield* new NotFound({ entity: 'customer' });
    if (customer.status !== 'active')
      return yield* new CustomerRetired({ customerId: request.customerId });
    // A storefront sale names the buyer it verified (ADR 0093 §4). An unlink
    // between the checkout's start and this charge refuses it, so the flow
    // undoes the sale rather than billing a record no longer theirs.
    if (request.partyId !== undefined) {
      const linked = yield* (yield* BuyerLinksTag).customerOfParty(
        organizationId,
        request.partyId,
      );
      if (linked !== request.customerId)
        return yield* new BuyerNotLinked({ vendorId: organizationId });
    }
    const ledger = yield* CustomerLedgerTag;
    return (yield* ledger.charge(organizationId, request, commandId)).movement;
  });

/** Undo a charge whose checkout compensated; idempotent (`sales.charge-account`). */
export const reverseAccountCharge = (
  organizationId: string,
  chargeId: string,
) =>
  Effect.flatMap(CustomerLedgerTag, ledger =>
    ledger.reverseCharge(organizationId, chargeId),
  );

/**
 * Credit a return's share to the customer's account, as the return flow's
 * `sales.credit-account` dispatches it after its refund (ADR 0089 §5). Not
 * refused for a retired customer: the goods came back and the money is
 * theirs, whatever the vendor decided about future sales.
 */
export const creditAccountForReturn = (
  organizationId: string,
  request: ReturnCreditRequest,
  commandId: string | undefined,
) =>
  Effect.gen(function* () {
    const customer = yield* customerOf(organizationId, request.customerId);
    if (customer === undefined)
      return yield* new NotFound({ entity: 'customer' });
    const ledger = yield* CustomerLedgerTag;
    return (yield* ledger.credit(organizationId, request, commandId)).movement;
  });

/** A customer's statement: the account, every movement, and how old the debt is. */
export interface AccountStatement {
  readonly customerId: string;
  /** Whose statement it is: the name and the address a mail goes to. */
  readonly customer: Customer;
  readonly account: CustomerAccount | undefined;
  readonly movements: readonly AccountMovement[];
  readonly aging: Aging;
  /** What is past its due date at `asOf`, by the customer's terms (ADR 0091 §2). */
  readonly overdue: number;
  /** The terms `overdue` was measured by. */
  readonly termDays: number;
  readonly asOf: Date;
}

export const statementOf = (
  organizationId: string,
  customerId: string,
  asOf: Date,
) =>
  Effect.gen(function* () {
    const customer = yield* customerOf(organizationId, customerId);
    if (customer === undefined)
      return yield* new NotFound({ entity: 'customer' });
    const ledger = yield* CustomerLedgerTag;
    const account = yield* ledger.account(organizationId, customerId);
    const movements = yield* ledger.movements(organizationId, customerId);
    const termDays = termDaysOf(customer, yield* ReceivablesDialsTag);
    return {
      customerId,
      customer,
      account,
      movements,
      aging: agingOf(movements, asOf),
      overdue: overdueOf(movements, termDays, asOf),
      termDays,
      asOf,
    } satisfies AccountStatement;
  });

/** What {@link statementOf} answers: the account, its lines and its aging. */
export type StatementRead = Effect.Success<ReturnType<typeof statementOf>>;
