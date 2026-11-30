/**
 * How the money arrived.
 *
 * TMF670's vocabulary, narrowed. The standard's `PaymentMethod` is a resource
 * with a stored token, an owner and an expiry; what a `Payment` needs to record
 * is only which *kind* of tender was used, so this is a closed set rather than a
 * second entity. A tokenized card belongs to the PSP adapter, not here.
 *
 * `cash` is the member that makes this worth existing at all. Every payment
 * before in-site selling was a card through the storefront, so the field could
 * be inferred; a vendor taking notes at a counter cannot be
 * ([ADR 0024](../../../../../docs/adr/0024-selling-through-a-vendors-own-channel.md)).
 * It is also the one method with no authorization step — see
 * {@link PaymentStatus}.
 *
 * `cod` is cash handed to a courier on delivery: never captured at checkout,
 * recorded as a collection once the courier reports it, for the one order it
 * paid (ADR 0070).
 *
 * `link` is a payment link the buyer paid into the seller's own acquirer
 * account: recorded once the seller confirms it, with their authorization
 * number as the provider reference, for the one order it paid (ADR 0081 §2).
 *
 * `account` is a counter sale the vendor carried on their customer's account:
 * recorded once the charge landed, with the account movement as its provider
 * reference. No money moved through a provider, so nothing is sent to one
 * (ADR 0088 §4).
 */
export const PaymentMethods = [
  'cash',
  'card',
  'voucher',
  'transfer',
  'cod',
  'link',
  'account',
] as const;

export type PaymentMethod = (typeof PaymentMethods)[number];

/** Narrow an unknown value (a request body, a Mongo document) to a method. */
export const isPaymentMethod = (value: unknown): value is PaymentMethod =>
  typeof value === 'string' &&
  (PaymentMethods as readonly string[]).includes(value);
