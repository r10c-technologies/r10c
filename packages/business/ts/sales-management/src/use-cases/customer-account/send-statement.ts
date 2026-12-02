import { permissionForUseCase } from '@entifix/authz';
import { type EntityId, NotFound, Unavailable, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { Customer } from '../../entities/customer';
import { CustomerEmailMissing } from '../../failures/sales-failures';
import {
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer';
import { composeStatementMail } from '../../values/statement-mail';
import { statementOf } from './account-flows';

/**
 * What `send-statement` accepts: the language to write it in — the vendor's
 * own, since the customer's is not something the record holds.
 */
export const SendStatementPayload = Schema.Struct({
  language: Schema.optional(Schema.Literals(['es', 'en'])),
});
export type SendStatementPayload = typeof SendStatementPayload.Type;

/**
 * Mail a customer their statement (ADR 0088 §9): the account, its aging and
 * every line, as the record page shows it, to the email the customer has on
 * file — never to an address the request names, so the verb cannot be used to
 * send a customer's account to anybody else. A retired customer still owes
 * what they owe, so their statement can still be sent.
 *
 * Idempotent on the request's key at the edge, so a double click sends one
 * mail; the mail itself is not stored.
 */
@useCase({
  entity: Customer,
  key: 'send-statement',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:customer.useCases.sendStatement',
  payload: SendStatementPayload,
  form: 'statement-mail',
  errors: [NotFound, CustomerEmailMissing, Unavailable],
})
export class SendStatementUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: SendStatementPayload;
    readonly at: Date;
  }) {
    return Effect.gen(function* () {
      const read = yield* statementOf(
        input.organizationId,
        String(input.id),
        input.at,
      );
      const customer = read.customer;
      const mail = composeStatementMail({
        customer,
        account: read.account,
        movements: read.movements,
        aging: read.aging,
        overdue: read.overdue,
        asOf: read.asOf,
        vendorName: yield* (yield* VendorNamesTag).nameOf(input.organizationId),
        language: input.payload.language ?? 'es',
      });
      if (mail === undefined)
        return yield* new CustomerEmailMissing({
          customerId: String(customer.id),
        });
      yield* (yield* StatementMailerTag).send(mail);
      return customer;
    });
  }
}

/** The permission this use case derives. Import it; never retype a verb. */
export const SEND_STATEMENT = permissionForUseCase(SendStatementUC);
