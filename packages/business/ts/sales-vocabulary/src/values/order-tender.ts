/**
 * How a buyer pays one vendor's order: a card captured at checkout, cash at a
 * vendor's counter, cash handed to a courier on delivery, a payment link the
 * seller sends and confirms once the money reached them
 * ([ADR 0081](../../../../../docs/adr/0081-an-order-waits-for-a-payment-the-seller-confirms-and-a-receipt-is-a-file.md)),
 * or the customer's account with the vendor, paid later
 * ([ADR 0088](../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)).
 *
 * Chosen **per seller** rather than per basket, because a checkout group holds
 * one order per vendor and only some vendors ship cash on delivery
 * ([ADR 0070](../../../../../docs/adr/0070-fulfilment-and-cash-on-delivery.md)).
 *
 * One closed set, here in `business:policy`, because four domains carry it and
 * none may import another: the order records it, payment captures or collects
 * by it, the shipping order knows how much the courier must collect, and the
 * flow catalog segments a checkout by it. `cod` is the wire value everywhere —
 * a recipe's segment tag and a fragment's `excludedFrom` included.
 *
 * Payment's own vocabulary is wider (`voucher`, `transfer`), because a payment
 * record describes money however it arrived; this is only what a buyer can
 * pick.
 */
export const OrderTenders = ['card', 'cash', 'cod', 'link', 'account'] as const;

export type OrderTender = (typeof OrderTenders)[number];

/** Narrow an unknown value (a request body, a Mongo document) to a tender. */
export const isOrderTender = (value: unknown): value is OrderTender =>
  typeof value === 'string' &&
  (OrderTenders as readonly string[]).includes(value);

/**
 * Whether a tender is paid outside the platform and confirmed by the seller:
 * `link` alone today. The checkout recipe asks this rather than comparing the
 * literal, so a bank deposit with a slip is a vocabulary edit, not a new
 * branch (ADR 0081 §1).
 */
export const confirmedBySeller = (tender: string): boolean => tender === 'link';

/**
 * Whether a tender is owed to the seller on the customer's account rather
 * than paid at the sale: `account` (ADR 0088 §4). No capture and no wait —
 * the charge to the account is the sale's last step before its commit point.
 */
export const onAccount = (tender: string): boolean => tender === 'account';

/**
 * Whether the money for a sale reaches the seller rather than the platform:
 * cash a courier collected, a link paid into the seller's own acquirer
 * account, or anything taken on a channel of the vendor's own — the counter's
 * cash and card terminal, a phone order — where the platform never holds the
 * money at all (ADR 0024). Only a storefront sale paid by card is the
 * platform's. Settlement writes the rest `collectedBy: 'vendor'`, and an order
 * cancelled with nothing collected voids its join (ADR 0069, ADR 0081 §5).
 *
 * `channelType` absent is a storefront sale: the order carries no channel then.
 */
export const collectedByVendor = (
  tender: string,
  channelType?: string,
): boolean =>
  tender === 'cod' ||
  tender === 'link' ||
  (channelType !== undefined && channelType !== 'storefront');
