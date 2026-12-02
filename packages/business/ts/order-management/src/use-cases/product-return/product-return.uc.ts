import { permissionForUseCase } from '@entifix/authz';
import { IdempotencyKeyTag } from '@entifix/business';
import { NotFound, useCase } from '@entifix/core';
import {
  FlowNotStarted,
  FlowStarterTag,
} from '@r10c/business-ts-flow-contracts';
import { SaleUnits } from '@r10c/business-ts-sales-vocabulary';
import { Context, Effect, Option, Schema } from 'effect';

import { ProductOrder } from '../../entities/product-order';
import { ProductReturn } from '../../entities/product-return';
import {
  OrderNotReturnable,
  ReturnInvalid,
  ReturnStale,
  ReturnWindowClosed,
} from '../../failures/order-failures';
import { ProductOrderStoreTag } from '../../ports/product-order-store';
import { ReturnRequestStoreTag } from '../../ports/return-request-store';
import type { OrderScope } from '../../values/order-scope';
import { ReturnLine } from '../../values/return-line';
import type { ReturnMode } from '../../values/return-request';
import {
  isReturnable,
  RETURNABLE_STATUSES,
  returnableOf,
  returnLineOf,
} from '../../values/return-share';

/** The recipe a return runs on the coordinator. */
export const RETURN_RECIPE = 'return';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

/**
 * How many days after the sale was handed over a vendor takes goods back —
 * the `order.returnWindowDays` configuration row (ADR 0089 §1).
 */
export class ReturnWindow extends Context.Service<
  ReturnWindow,
  { readonly days: number }
>()('ReturnWindow') {}

/** What `return` accepts: which lines came back, how much of each, and why. */
export const ReturnPayload = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      quantity: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ),
  reason: Schema.String.check(Schema.isMaxLength(500)),
});
export type ReturnPayload = typeof ReturnPayload.Type;

/**
 * Take goods back from a fulfilled order
 * ([ADR 0089](../../../../../../docs/adr/0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md)):
 * part of it or all, by line, within the vendor's return window.
 *
 * The verb **prices** the return — each line's share of its money and tax,
 * against what earlier returns hold of it — and starts the return flow, which
 * claims the quantities, gives the money back by the sale's tender, puts the
 * goods back on the shelf and settles. It answers the flow to follow, never
 * its outcome (ADR 0073). The cashier takes goods back at the counter, so it
 * is granted to every member, like a payment on account.
 */
@useCase({
  entity: ProductOrder,
  key: 'return',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:product-order.useCases.return',
  payload: ReturnPayload,
  form: 'product-return',
  availableWhen: { member: 'status', in: RETURNABLE_STATUSES },
  recipe: 'return',
  errors: [
    NotFound,
    OrderNotReturnable,
    ReturnWindowClosed,
    ReturnInvalid,
    FlowNotStarted,
  ],
})
export class RecordReturnUC {
  /**
   * The return this payload makes of `order`, priced — or why it is refused.
   * Pure over the order as read: the claim, which holds the quantities, is
   * where two returns racing are told apart.
   */
  static prepare(input: {
    readonly order: ProductOrder;
    readonly payload: ReturnPayload;
    readonly recordedBy: string;
    readonly now: Date;
    readonly windowDays: number;
  }): Effect.Effect<
    ProductReturn,
    OrderNotReturnable | ReturnWindowClosed | ReturnInvalid
  > {
    const { order, payload, now, windowDays } = input;
    const orderId = String(order.id);
    if (!isReturnable(order.status))
      return Effect.fail(
        new OrderNotReturnable({ orderId, standing: order.status }),
      );
    const handedOver = order.fulfilledAt ?? order.placedAt ?? now;
    if (now.getTime() - handedOver.getTime() > windowDays * DAY_MILLISECONDS)
      return Effect.fail(new ReturnWindowClosed({ orderId, windowDays }));
    if (payload.lines.length === 0)
      return Effect.fail(new ReturnInvalid({ problem: 'empty' }));
    const lines: ReturnLine[] = [];
    const seen: number[] = [];
    for (const { itemIndex, quantity } of payload.lines) {
      if (seen.includes(itemIndex))
        return Effect.fail(
          new ReturnInvalid({ problem: 'duplicate', itemIndex }),
        );
      seen.push(itemIndex);
      const item = order.items[itemIndex];
      if (item === undefined)
        return Effect.fail(
          new ReturnInvalid({ problem: 'unknownLine', itemIndex }),
        );
      if (quantity > returnableOf(item))
        return Effect.fail(
          new ReturnInvalid({ problem: 'exceeds', itemIndex }),
        );
      lines.push(returnLineOf(item, itemIndex, quantity));
    }
    // A return gives money back; one worth nothing would have no refund to
    // pivot on. Return more of the line, or the goods as a gift.
    if (lines.every(line => line.amount === 0))
      return Effect.fail(new ReturnInvalid({ problem: 'noValue' }));
    const productReturn = new ProductReturn();
    productReturn.id = globalThis.crypto.randomUUID();
    productReturn.orderId = orderId;
    productReturn.orderNumber = order.number;
    productReturn.vendorId = order.vendorId;
    productReturn.groupId = order.groupId;
    productReturn.paymentMethod = order.paymentMethod;
    if (order.customerId !== undefined)
      productReturn.customerId = order.customerId;
    productReturn.lines = lines;
    productReturn.amount = lines.reduce((sum, line) => sum + line.amount, 0);
    productReturn.taxableBase = lines.reduce(
      (sum, line) => sum + line.taxableBase,
      0,
    );
    productReturn.taxAmount = lines.reduce(
      (sum, line) => sum + line.taxAmount,
      0,
    );
    productReturn.currency = order.currency;
    productReturn.reason = payload.reason.trim();
    productReturn.recordedBy = input.recordedBy;
    productReturn.recordedAt = now;
    return Effect.succeed(productReturn);
  }
}

/** The permission the verb derives. Import it; never retype the verb. */
export const RETURN_PRODUCT_ORDER = permissionForUseCase(RecordReturnUC);

/** One line as the return flow carries it, the stock to put back with it. */
export const ReturnFlowLine = Schema.Struct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  offeringId: Schema.NonEmptyString,
  name: Schema.String,
  unit: Schema.Literals(SaleUnits),
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
  prior: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  amount: Schema.Int,
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
  stockOfferingId: Schema.optionalKey(Schema.NonEmptyString),
  stockUnit: Schema.optionalKey(Schema.Literals(SaleUnits)),
  stockQuantity: Schema.optionalKey(Schema.Int),
  kitComponents: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        offeringId: Schema.NonEmptyString,
        quantity: Schema.Int,
        stockOfferingId: Schema.NonEmptyString,
        stockUnit: Schema.Literals(SaleUnits),
        stockQuantity: Schema.Int,
      }),
    ),
  ),
});
export type ReturnFlowLine = typeof ReturnFlowLine.Type;

/**
 * What the claim step receives: the return as the verb priced it, which the
 * claim writes as it is (ADR 0089 §2).
 */
export const ReturnClaimPayload = Schema.Struct({
  returnId: Schema.NonEmptyString,
  orderId: Schema.NonEmptyString,
  reason: Schema.String,
  recordedBy: Schema.String,
  recordedAt: Schema.String,
  lines: Schema.Array(ReturnFlowLine).check(Schema.isMinLength(1)),
});
export type ReturnClaimPayload = typeof ReturnClaimPayload.Type;

/** A return line as the flow carries it. */
const flowLineOf = (line: ReturnLine): ReturnFlowLine => ({
  itemIndex: line.itemIndex,
  offeringId: line.offeringId,
  name: line.name,
  // Every order line states its unit (ADR 0082 §6), and a return copies it.
  unit: line.saleUnit as ReturnFlowLine['unit'],
  quantity: line.quantity,
  prior: line.prior,
  amount: line.amount,
  taxableBase: line.taxableBase,
  taxAmount: line.taxAmount,
  ...(line.stockOfferingId === undefined ||
  line.stockUnit === undefined ||
  line.stockQuantity === undefined
    ? {}
    : {
        stockOfferingId: line.stockOfferingId,
        stockUnit: line.stockUnit,
        stockQuantity: line.stockQuantity,
      }),
  ...(line.kitComponents === undefined
    ? {}
    : {
        kitComponents: line.kitComponents.map(component => ({
          offeringId: component.offeringId,
          quantity: component.quantity,
          stockOfferingId: component.stockOfferingId,
          stockUnit: component.stockUnit,
          stockQuantity: component.stockQuantity,
        })),
      }),
});

/**
 * What the return flow starts from, all of it stated by order-service from
 * the stored order and the return it priced — the authority on both: whose
 * order, how it was paid, the customer an account sale is credited to, the
 * money and the lines.
 */
export const returnInput = (
  productReturn: ProductReturn,
  order: Pick<ProductOrder, 'buyerId'>,
  /** A return a buyer asked for, and how its goods come back (ADR 0090). */
  requested?: { readonly requestId: string; readonly mode: ReturnMode },
) => ({
  returnId: String(productReturn.id),
  orderId: productReturn.orderId,
  orderNumber: productReturn.orderNumber,
  vendorId: productReturn.vendorId,
  paymentMethod: productReturn.paymentMethod,
  amount: productReturn.amount,
  currency: productReturn.currency,
  reason: productReturn.reason,
  recordedBy: productReturn.recordedBy,
  recordedAt: (productReturn.recordedAt as Date).toISOString(),
  lines: productReturn.lines.map(flowLineOf),
  ...(productReturn.customerId === undefined
    ? {}
    : { customerId: productReturn.customerId }),
  ...(order.buyerId === undefined ? {} : { buyerId: order.buyerId }),
  // Over the counter unless the vendor accepted a request for pickup.
  mode: requested?.mode ?? 'counter',
  ...(requested === undefined ? {} : { requestId: requested.requestId }),
});

/**
 * A vendor or an operator taking goods back on one vendor order — the
 * vendor's own, since the narrowing never shows them another's. Keyed on the
 * order and the request: a retried request is the same flow.
 */
export const returnOrderAsStaff = (input: {
  readonly orderId: string;
  readonly scope: OrderScope;
  readonly payload: ReturnPayload;
  readonly recordedBy: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const store = yield* ProductOrderStoreTag;
    const order =
      input.scope.kind === 'buyer' || input.scope.kind === 'nothing'
        ? undefined
        : yield* store.get(input.orderId);
    if (
      order === undefined ||
      (input.scope.kind === 'vendor' &&
        order.vendorId !== input.scope.organizationId)
    )
      return yield* new NotFound({ entity: 'product-order' });
    const window = yield* ReturnWindow;
    const productReturn = yield* RecordReturnUC.prepare({
      order,
      payload: input.payload,
      recordedBy: input.recordedBy,
      now: input.now,
      windowDays: window.days,
    });
    const requestKey = Option.getOrUndefined(
      yield* Effect.serviceOption(IdempotencyKeyTag),
    );
    const flows = yield* FlowStarterTag;
    return yield* flows.start(
      RETURN_RECIPE,
      returnInput(productReturn, order),
      `return:${input.orderId}:${requestKey ?? String(productReturn.id)}`,
    );
  });

/** A claim's payload, as the return it writes. */
const returnOf = (
  claim: ReturnClaimPayload,
  order: ProductOrder,
): ProductReturn => {
  const productReturn = new ProductReturn();
  productReturn.id = claim.returnId;
  productReturn.orderId = claim.orderId;
  productReturn.orderNumber = order.number;
  productReturn.vendorId = order.vendorId;
  productReturn.groupId = order.groupId;
  productReturn.paymentMethod = order.paymentMethod;
  if (order.customerId !== undefined)
    productReturn.customerId = order.customerId;
  productReturn.lines = claim.lines.map(line =>
    Object.assign(new ReturnLine(), {
      itemIndex: line.itemIndex,
      offeringId: line.offeringId,
      name: line.name,
      saleUnit: line.unit,
      quantity: line.quantity,
      prior: line.prior,
      amount: line.amount,
      taxableBase: line.taxableBase,
      taxAmount: line.taxAmount,
      ...(line.stockOfferingId === undefined
        ? {}
        : {
            stockOfferingId: line.stockOfferingId,
            stockUnit: line.stockUnit,
            stockQuantity: line.stockQuantity,
          }),
      ...(line.kitComponents === undefined
        ? {}
        : { kitComponents: line.kitComponents }),
    }),
  );
  productReturn.amount = claim.lines.reduce((sum, l) => sum + l.amount, 0);
  productReturn.taxableBase = claim.lines.reduce(
    (sum, l) => sum + l.taxableBase,
    0,
  );
  productReturn.taxAmount = claim.lines.reduce(
    (sum, l) => sum + l.taxAmount,
    0,
  );
  productReturn.currency = order.currency;
  productReturn.reason = claim.reason;
  productReturn.recordedBy = claim.recordedBy;
  productReturn.recordedAt = new Date(claim.recordedAt);
  return productReturn;
};

/**
 * The return flow's claim (`order.claim-return`): hold each line's quantity
 * and write the return `pending`, refused when the order is no longer
 * returnable or a line moved since the return was priced.
 */
export const claimReturn = (
  claim: ReturnClaimPayload,
  commandId: string | undefined,
) =>
  Effect.gen(function* () {
    const store = yield* ProductOrderStoreTag;
    const order = yield* store.get(claim.orderId);
    if (order === undefined)
      return yield* new NotFound({ entity: 'product-order' });
    const outcome = yield* store.claimReturn(returnOf(claim, order), commandId);
    switch (outcome._tag) {
      case 'claimed':
      case 'replayed':
        return outcome.productReturn;
      case 'notReturnable':
        return yield* new OrderNotReturnable({
          orderId: claim.orderId,
          standing: outcome.standing,
        });
      case 'stale':
        return yield* new ReturnStale({ orderId: claim.orderId });
      case 'notFound':
        return yield* new NotFound({ entity: 'product-order' });
    }
  });

/** The claim's compensation; `false` when there was nothing to release. */
export const releaseReturn = (returnId: string) =>
  Effect.gen(function* () {
    const released = yield* (yield* ProductOrderStoreTag).releaseReturn(
      returnId,
    );
    // A buyer's accepted request whose return will not go ahead lapses, so
    // they may ask again (ADR 0090 §5). Before the answer: a retried release
    // lapses it again, and a lapsed one stays.
    yield* (yield* ReturnRequestStoreTag).lapse(returnId, new Date());
    return released;
  });

/**
 * The return flow's settle (`order.settle-return`), after its refund: the
 * quantities become returned, the order's status follows, and
 * `order.returned` is announced.
 */
export const settleReturn = (returnId: string, commandId: string | undefined) =>
  Effect.gen(function* () {
    const store = yield* ProductOrderStoreTag;
    const settled = yield* store.settleReturn(returnId, commandId);
    if (settled === undefined)
      return yield* new NotFound({ entity: 'product-return' });
    return settled;
  });
