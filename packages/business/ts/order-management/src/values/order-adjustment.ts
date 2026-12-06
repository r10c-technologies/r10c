import { accessor } from '@entifix/core';
import {
  lineTotal,
  type PricePer,
  quantitySlack,
  type SaleUnit,
} from '@r10c/business-ts-sales-vocabulary';
import { Schema } from 'effect';

/**
 * Where a seller's adjustment stands (ADR 0092 §3–§4): `proposed` waits for
 * the buyer, `accepted` is the adjustment flow running, `applied` rewrote the
 * order's lines, and `rejected` and `failed` left the order as placed.
 */
export const AdjustmentStatuses = [
  'proposed',
  'accepted',
  'applied',
  'rejected',
  'failed',
] as const;
export type AdjustmentStatus = (typeof AdjustmentStatuses)[number];

export const AdjustmentStatusTones = {
  proposed: 'warning',
  accepted: 'info',
  applied: 'success',
  rejected: 'neutral',
  failed: 'danger',
} as const;

/**
 * While one of these stands the order's lines may still move, so the seller's
 * payment confirmation is refused `adjustmentPending` (ADR 0092 §3).
 */
export const PENDING_ADJUSTMENT: readonly AdjustmentStatus[] = [
  'proposed',
  'accepted',
];

/**
 * A proposal replaces another only while nothing is running and nothing was
 * applied: one adjustment applies per order (ADR 0092 §2).
 */
export const REPLACEABLE_ADJUSTMENT: readonly AdjustmentStatus[] = [
  'proposed',
  'rejected',
  'failed',
];

/** The adjustments that close an order to another: running, or applied. */
export const CLOSING_ADJUSTMENT: readonly AdjustmentStatus[] =
  AdjustmentStatuses.filter(status => !REPLACEABLE_ADJUSTMENT.includes(status));

/** One line a seller adjusted: which, from what, to what, and its new total. */
export class AdjustedLine {
  // #region properties
  #itemIndex = 0;
  #previousQuantity = 0;
  #quantity = 0;
  #lineTotal = 0;
  // #endregion

  // #region accessors
  @accessor({
    type: 'number',
    labelKey: 'entity:product-order.fields.adjustedLine.itemIndex',
    display: 'none',
  })
  get itemIndex(): number {
    return this.#itemIndex;
  }
  set itemIndex(value: number) {
    this.#itemIndex = value;
  }

  /** The line's quantity when the adjustment was proposed, in its scale. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-order.fields.adjustedLine.previousQuantity',
  })
  get previousQuantity(): number {
    return this.#previousQuantity;
  }
  set previousQuantity(value: number) {
    this.#previousQuantity = value;
  }

  /** The quantity measured, in the line's scale (ADR 0082 §2). */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-order.fields.adjustedLine.quantity',
  })
  get quantity(): number {
    return this.#quantity;
  }
  set quantity(value: number) {
    this.#quantity = value;
  }

  /** The line's total at the placed price, by the one `lineTotal`. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-order.fields.adjustedLine.lineTotal',
  })
  get lineTotal(): number {
    return this.#lineTotal;
  }
  set lineTotal(value: number) {
    this.#lineTotal = value;
  }
  // #endregion
}

/** What a seller names: a line, and the quantity measured for it. */
export const AdjustmentLineSchema = Schema.Struct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
});

/** The `adjust-lines` verb's body: one line or more. */
export const AdjustLinesPayload = Schema.Struct({
  lines: Schema.Array(AdjustmentLineSchema).check(Schema.isMinLength(1)),
});
export type AdjustLinesPayload = typeof AdjustLinesPayload.Type;

/** A line as an adjustment reads it off the order. */
export interface AdjustableItem {
  readonly quantity: number;
  readonly amount: number;
  readonly pricePer?: PricePer | undefined;
  readonly saleUnit?: SaleUnit | undefined;
  readonly lineTotal: number;
  readonly stockOfferingId?: string | undefined;
  readonly kitComponents?: readonly unknown[] | undefined;
}

/** Why a requested line cannot be adjusted, for the failure to name. */
export type AdjustmentProblem =
  | { readonly kind: 'unknownLine'; readonly itemIndex: number }
  | { readonly kind: 'notAdjustable'; readonly itemIndex: number }
  | { readonly kind: 'repeated'; readonly itemIndex: number }
  | {
      readonly kind: 'outOfRange';
      readonly itemIndex: number;
      readonly minimum: number;
      readonly maximum: number;
    }
  | { readonly kind: 'belowOneMinorUnit'; readonly itemIndex: number };

/**
 * Price an adjustment on the placed terms (ADR 0092 §2): each named line's
 * new quantity, within `maxPercent` of the quantity it stands at, totalled
 * by the one `lineTotal` at its placed price — never re-priced, so a tier the
 * smaller cut falls below still applies. Only a line on its own offering's
 * stock moves: a presentation draws on a base and a kit on its components,
 * and neither is measured at the counter. A line whose vendor holds no stock
 * took no hold, and the adjustment's resize refuses it (ADR 0092 §4). The order's new total is the sum of
 * its lines, whatever the regime: tax is apportioned inside that total.
 */
export const priceAdjustment = (
  items: readonly AdjustableItem[],
  requested: AdjustLinesPayload['lines'],
  maxPercent: number,
):
  | {
      readonly ok: true;
      readonly lines: readonly AdjustedLine[];
      readonly totalAmount: number;
    }
  | { readonly ok: false; readonly problem: AdjustmentProblem } => {
  const seen = new Set<number>();
  const lines: AdjustedLine[] = [];
  for (const { itemIndex, quantity } of requested) {
    const item = items[itemIndex];
    if (item === undefined)
      return { ok: false, problem: { kind: 'unknownLine', itemIndex } };
    if (seen.has(itemIndex))
      return { ok: false, problem: { kind: 'repeated', itemIndex } };
    seen.add(itemIndex);
    if (
      item.stockOfferingId !== undefined ||
      item.kitComponents !== undefined ||
      item.saleUnit === undefined
    )
      return { ok: false, problem: { kind: 'notAdjustable', itemIndex } };
    const slack = quantitySlack(item.quantity, maxPercent);
    const minimum = Math.max(1, item.quantity - slack);
    const maximum = item.quantity + slack;
    if (quantity < minimum || quantity > maximum)
      return {
        ok: false,
        problem: { kind: 'outOfRange', itemIndex, minimum, maximum },
      };
    const total = lineTotal({
      amount: item.amount,
      pricePer: item.pricePer ?? 1,
      quantity,
      saleUnit: item.saleUnit,
    });
    if (total === 0)
      return { ok: false, problem: { kind: 'belowOneMinorUnit', itemIndex } };
    lines.push(
      Object.assign(new AdjustedLine(), {
        itemIndex,
        previousQuantity: item.quantity,
        quantity,
        lineTotal: total,
      }),
    );
  }
  const byIndex = new Map(lines.map(line => [line.itemIndex, line]));
  return {
    ok: true,
    lines,
    totalAmount: items.reduce(
      (sum, item, index) =>
        sum + (byIndex.get(index)?.lineTotal ?? item.lineTotal),
      0,
    ),
  };
};
