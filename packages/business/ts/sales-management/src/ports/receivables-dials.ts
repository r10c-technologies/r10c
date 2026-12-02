import { Context } from 'effect';

import type { Customer } from '../entities/customer';

/**
 * The receivables dials a vendor did not set on the customer (ADR 0091):
 * configuration rows, read once by the shell.
 */
export interface ReceivablesDials {
  /** `customer.defaultTermDays`: days a debit has before it falls due. */
  readonly defaultTermDays: number;
  /** `customer.dunningIntervalDays`: the least time between two reminders. */
  readonly dunningIntervalDays: number;
}

export class ReceivablesDialsTag extends Context.Service<
  ReceivablesDialsTag,
  ReceivablesDials
>()('ReceivablesDialsTag') {}

/** The customer's own terms, or the vendor-wide default. */
export const termDaysOf = (customer: Customer, dials: ReceivablesDials) =>
  customer.paymentTermDays ?? dials.defaultTermDays;
