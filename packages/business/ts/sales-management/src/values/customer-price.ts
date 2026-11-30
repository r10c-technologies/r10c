import { accessor } from '@entifix/core';
import {
  type ChargedPrice,
  type PriceSource,
  tieredPrice,
  type TieredUnitPrice,
} from '@r10c/business-ts-sales-vocabulary';
import { Schema } from 'effect';

/**
 * The most offerings one customer's price list names. A list is negotiated
 * line by line at the counter, and one longer than this is a second price
 * level rather than a customer's terms.
 */
export const MAX_CUSTOMER_PRICES = 200;

/** One row of a customer's price list, as a body carries it. */
export const CustomerPriceSchema = Schema.Struct({
  offeringId: Schema.String.check(Schema.isMinLength(1)),
  amount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
});
export type CustomerPrice = typeof CustomerPriceSchema.Type;

/**
 * One row of a customer's `prices` composition: what `pricePer` units of one
 * offering cost this customer, in the offering's own currency and unit
 * (ADR 0088 §2). A value with no id, never addressed apart from its customer.
 */
export class CustomerPriceRow implements CustomerPrice {
  #offeringId: string;
  #amount: number;

  constructor(offeringId = '', amount = 0) {
    this.#offeringId = offeringId;
    this.#amount = amount;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:customer-price.fields.offeringId',
    required: true,
  })
  get offeringId(): string {
    return this.#offeringId;
  }
  set offeringId(value: string) {
    this.#offeringId = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:customer-price.fields.amount',
    required: true,
  })
  get amount(): number {
    return this.#amount;
  }
  set amount(value: number) {
    this.#amount = value;
  }
}

export interface CustomerCharge extends ChargedPrice {
  readonly priceSource: PriceSource;
}

/**
 * What a customer pays for `quantity` of an offering (ADR 0088 §2): the
 * published price or the volume price the quantity reaches, unless the
 * customer's own price is lower — a customer's terms are never worse than a
 * walk-in's buying the same quantity. Pure, so the till's preview and the
 * sale price a line the same way.
 */
export const customerPriceOf = (
  price: TieredUnitPrice,
  quantity: number,
  prices: readonly CustomerPrice[] | undefined,
  offeringId: string,
): CustomerCharge => {
  const tiered = tieredPrice(price, quantity);
  const own = prices?.find(row => row.offeringId === offeringId);
  if (own !== undefined && own.amount < tiered.amount)
    return { amount: own.amount, priceSource: 'customer' };
  return {
    ...tiered,
    priceSource: tiered.tierFrom === undefined ? 'list' : 'tier',
  };
};
