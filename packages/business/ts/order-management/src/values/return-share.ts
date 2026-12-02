import type { KitStock } from '@r10c/business-ts-sales-vocabulary';

import type { OrderItem } from './order-item';
import type { OrderStatus } from './order-status';
import { ReturnLine } from './return-line';

/**
 * The statuses a return is legal from (ADR 0089 §1): the sale was handed
 * over — delivered, or closed at the counter — and something of it is still
 * the customer's. A `returned` order has nothing left to give back.
 */
export const RETURNABLE_STATUSES = [
  'fulfilled',
  'partially-returned',
] as const satisfies readonly OrderStatus[];

/** Whether an order standing at `status` may take a return. */
export const isReturnable = (status: OrderStatus): boolean =>
  (RETURNABLE_STATUSES as readonly string[]).includes(status);

/** ⌊a × b ÷ c⌋, exact for any integers a ledger holds. */
const floorShare = (total: number, part: number, whole: number): number =>
  Number((BigInt(total) * BigInt(part)) / BigInt(whole));

/**
 * The share of `total` that `quantity` more of `sold` is worth, given `prior`
 * already returned: the difference of two floors, so the shares of every
 * return on one line **telescope** to `total` exactly — the last unit takes
 * whatever centavo the earlier floors left (ADR 0089 §2).
 */
export const shareOf = (
  total: number,
  sold: number,
  prior: number,
  quantity: number,
): number =>
  floorShare(total, prior + quantity, sold) - floorShare(total, prior, sold);

/** How much of a line is still the customer's to bring back. */
export const returnableOf = (item: OrderItem): number =>
  item.quantity - item.returnedQuantity - item.returningQuantity;

/**
 * One line of a return of `quantity` from `item`, priced against what earlier
 * returns hold of it. Its stock — a presentation's base, a kit's components —
 * is that same share of what the line took, so the goods going back sum to
 * the goods sold.
 */
export const returnLineOf = (
  item: OrderItem,
  itemIndex: number,
  quantity: number,
): ReturnLine => {
  const prior = item.returnedQuantity + item.returningQuantity;
  const share = (total: number) =>
    shareOf(total, item.quantity, prior, quantity);
  const line = new ReturnLine();
  line.itemIndex = itemIndex;
  line.offeringId = item.offeringId;
  line.name = item.name;
  line.saleUnit = item.saleUnit;
  line.quantity = quantity;
  line.prior = prior;
  line.amount = share(item.lineTotal);
  line.taxableBase = share(item.taxableBase);
  line.taxAmount = share(item.taxAmount);
  if (item.stockOfferingId !== undefined) {
    line.stockOfferingId = item.stockOfferingId;
    line.stockUnit = item.stockUnit;
    // A line that drew on a base states how much (ADR 0082 §7).
    line.stockQuantity = share(item.stockQuantity as number);
  }
  if (item.kitComponents !== undefined && item.kitComponents.length > 0) {
    line.kitComponents = item.kitComponents.map((component): KitStock => ({
      ...component,
      quantity: share(component.quantity),
      stockQuantity: share(component.stockQuantity),
    }));
  }
  return line;
};

/**
 * Where an order stands once its returns settled: `returned` when every line
 * came back whole, `partially-returned` otherwise.
 */
export const returnedStatusOf = (
  items: readonly Pick<OrderItem, 'quantity' | 'returnedQuantity'>[],
): Extract<OrderStatus, 'partially-returned' | 'returned'> =>
  items.every(item => item.returnedQuantity >= item.quantity)
    ? 'returned'
    : 'partially-returned';
