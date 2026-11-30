import { Effect } from 'effect';

import type { Customer } from '../../entities/customer';
import { counterBuyerTax } from '../counter-sale/counter-sale';
import { customerOf } from './account-flows';

/**
 * A customer as a save writes it (ADR 0088 §2).
 *
 * - **The price list is `set-prices`' alone**, which checks each row against
 *   what the vendor publishes: a save carries the stored rows across, and a
 *   new customer starts with none — so prices in a body never price a sale.
 * - **The fiscal identity is checked as a sale checks it**, and stored
 *   normalized, so a customer the till names can always be documented to.
 */
export const prepareCustomer = (customer: Customer, organizationId: string) =>
  Effect.gen(function* () {
    const tax = yield* counterBuyerTax({
      idType: customer.taxIdType,
      ...(customer.taxId === undefined ? {} : { taxId: customer.taxId }),
      name: customer.name,
    });
    customer.taxId = tax.idType === 'cf' ? undefined : tax.taxId;
    const stored =
      customer.id == null
        ? undefined
        : yield* customerOf(organizationId, String(customer.id));
    customer.prices = stored?.prices;
    return customer;
  });
