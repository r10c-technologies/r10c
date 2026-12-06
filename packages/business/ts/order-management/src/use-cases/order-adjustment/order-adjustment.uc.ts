import { permissionForUseCase } from '@entifix/authz';
import { NotFound, useCase } from '@entifix/core';
import { InvalidBody } from '@r10c/business-ts-common';
import { FlowStarterTag } from '@r10c/business-ts-flow-contracts';
import { holdReferenceOf } from '@r10c/business-ts-order-contracts';
import {
  LineBelowOneMinorUnit,
  type SaleUnit,
} from '@r10c/business-ts-sales-vocabulary';
import { Context, Effect, Schema } from 'effect';

import type { CheckoutGroup } from '../../entities/checkout-group';
import { ProductOrder } from '../../entities/product-order';
import {
  AdjustmentClosed,
  AdjustmentOutOfRange,
  CancelNotAuthorized,
  LineNotAdjustable,
  NoAdjustmentProposed,
  OrderNotAwaitingPayment,
} from '../../failures/order-failures';
import { composeAdjustmentMail } from '../../notifications/receipt-mail';
import { BuyerNotifierTag } from '../../ports/buyer-notifier';
import {
  type AdjustmentApplication,
  CheckoutGroupStoreTag,
  ProductOrderStoreTag,
} from '../../ports/product-order-store';
import {
  AccessLinkHours,
  verifyReceiptCapability,
} from '../../values/cancel-capability';
import {
  AdjustLinesPayload,
  type AdjustmentProblem,
  CLOSING_ADJUSTMENT,
  priceAdjustment,
  REPLACEABLE_ADJUSTMENT,
} from '../../values/order-adjustment';
import type { OrderItem } from '../../values/order-item';
import type { OrderScope } from '../../values/order-scope';
import { statusesBefore } from '../../values/order-transition';
import {
  accessLinkOf,
  groupForBuyer,
  issueAccessLink,
  orderInScope,
} from '../order-flows';

/** The flow an accepted adjustment runs (ADR 0092 §4). */
export const ADJUSTMENT_RECIPE = 'adjustment';

/**
 * How far either way a seller may move a line, in percent of the quantity it
 * stands at: `order.adjustMaxPercent`, a configuration row (ADR 0092 §2).
 */
export class AdjustMaxPercentTag extends Context.Service<
  AdjustMaxPercentTag,
  number
>()('AdjustMaxPercentTag') {}

/**
 * The seller states what a measured line actually came to, before the buyer
 * pays (ADR 0092): a cut of cloth, cable or chain that came out longer or
 * shorter than ordered. Legal only while the order waits for its payment, and
 * proposed rather than written — the buyer, told by mail, accepts it from their
 * receipt, and until they answer the payment is not confirmed.
 */
@useCase({
  entity: ProductOrder,
  key: 'adjust-lines',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:product-order.useCases.adjustLines',
  // One adjustment applies per order: none is offered once one runs or ran.
  availableWhen: [
    { member: 'status', in: statusesBefore('confirm-payment') },
    { member: 'adjustmentStatus', notIn: CLOSING_ADJUSTMENT },
  ],
  payload: AdjustLinesPayload,
  form: 'order-adjustment',
  errors: [
    NotFound,
    InvalidBody,
    OrderNotAwaitingPayment,
    AdjustmentClosed,
    LineNotAdjustable,
    AdjustmentOutOfRange,
    LineBelowOneMinorUnit,
  ],
})
export class AdjustLinesUC {
  static run(
    order: Pick<ProductOrder, 'id' | 'status' | 'adjustmentStatus'>,
  ): Effect.Effect<void, OrderNotAwaitingPayment | AdjustmentClosed> {
    if (order.status !== 'awaiting-payment')
      return Effect.fail(
        new OrderNotAwaitingPayment({
          orderId: String(order.id),
          standing: order.status,
        }),
      );
    return order.adjustmentStatus === undefined ||
      REPLACEABLE_ADJUSTMENT.includes(order.adjustmentStatus)
      ? Effect.void
      : Effect.fail(
          new AdjustmentClosed({
            orderId: String(order.id),
            standing: order.adjustmentStatus,
          }),
        );
  }
}

/** The permission {@link AdjustLinesUC} derives. */
export const ADJUST_LINES = permissionForUseCase(AdjustLinesUC);

/** The failure one priced line answers, naming what it can. */
const refusalOf = (order: ProductOrder, problem: AdjustmentProblem) => {
  switch (problem.kind) {
    case 'unknownLine':
      return new InvalidBody({
        reason: `the order has no line ${String(problem.itemIndex)}`,
      });
    case 'repeated':
      return new InvalidBody({
        reason: `line ${String(problem.itemIndex)} is named twice`,
      });
    case 'notAdjustable':
      return new LineNotAdjustable({ itemIndex: problem.itemIndex });
    case 'outOfRange':
      return new AdjustmentOutOfRange({
        itemIndex: problem.itemIndex,
        minimum: problem.minimum,
        maximum: problem.maximum,
      });
    case 'belowOneMinorUnit': {
      // Priced, so the line exists and states its unit.
      const item = order.items[problem.itemIndex] as OrderItem;
      return new LineBelowOneMinorUnit({
        offeringId: item.offeringId,
        saleUnit: item.saleUnit as SaleUnit,
      });
    }
  }
};

/**
 * The buyer learns of a proposal by mail, as of a return decision, with a
 * fresh access link to the receipt they answer it from (ADR 0076 §6): only
 * the latest link opens anything, so a retry replaces it. A send that fails
 * is on the trace, and the proposal stands — the receipt shows it.
 *
 * ⚠️ **No contact, no link.** A link is drawn only for a mail there is
 * someone to send to: drawing one replaces the link the buyer holds and
 * stamps the send that rate-limits "find my order", for nothing, on a counter
 * sale or a receipt whose contact was removed.
 */
const tellBuyer = (order: ProductOrder) =>
  Effect.gen(function* () {
    // Placed into its group, so the group is there.
    const current = (yield* (yield* CheckoutGroupStoreTag).get(
      order.groupId,
    )) as CheckoutGroup;
    if (current.contact.length === 0) return;
    const issued = yield* issueAccessLink({ groupId: order.groupId });
    // A receipt past its window has no link to send the buyer to: the
    // proposal stands, and the trace says why nobody was told.
    if (issued === undefined) {
      return yield* Effect.annotateCurrentSpan(
        'adjustment.mail.skipped',
        'receipt-closed',
      );
    }
    const { group, token } = issued;
    // There is a contact, so there is a mail.
    const mail = composeAdjustmentMail({
      group,
      order,
      link: yield* accessLinkOf(group, token),
      linkHours: yield* AccessLinkHours,
    }) as NonNullable<ReturnType<typeof composeAdjustmentMail>>;
    yield* (yield* BuyerNotifierTag)
      .send(mail)
      .pipe(
        Effect.catch(failure =>
          Effect.annotateCurrentSpan('adjustment.mail.failure', failure.code),
        ),
      );
  });

/**
 * Propose an adjustment (`adjust-lines`): price it on the placed terms and
 * write it on the order, one conditional write that replaces a proposal
 * nobody answered. An order that moved meanwhile answers where it stands.
 */
export const adjustLines = (input: {
  readonly orderId: string;
  readonly scope: OrderScope;
  readonly payload: AdjustLinesPayload;
  readonly proposedBy: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const order = yield* orderInScope(input.orderId, input.scope);
    yield* AdjustLinesUC.run(order);
    const priced = priceAdjustment(
      order.items,
      input.payload.lines,
      yield* AdjustMaxPercentTag,
    );
    if (!priced.ok) return yield* refusalOf(order, priced.problem);
    const proposed = yield* (yield* ProductOrderStoreTag).proposeAdjustment(
      input.orderId,
      {
        id: globalThis.crypto.randomUUID(),
        lines: priced.lines,
        totalAmount: priced.totalAmount,
        proposedBy: input.proposedBy,
        proposedAt: input.now,
      },
    );
    if (proposed !== undefined) {
      yield* tellBuyer(proposed);
      return proposed;
    }
    // Lost to a move made since it was read: answered as the order now stands.
    const current = (yield* (yield* ProductOrderStoreTag).get(
      input.orderId,
    )) as ProductOrder;
    yield* AdjustLinesUC.run(current);
    return yield* new AdjustmentClosed({
      orderId: input.orderId,
      standing: current.adjustmentStatus ?? current.status,
    });
  });

/**
 * What the adjustment flow starts from, all of it read off the stored order
 * (ADR 0092 §4): the adjustment and the revision it was priced on, the vendor
 * whose holds move, the seller's regime the coordinator re-taxes under, and
 * every line of the document — each with its gross and treatment, and the
 * moved ones with the hold they resize.
 */
export const adjustmentInput = (
  order: ProductOrder,
  capabilityDigest?: string,
) => {
  const moved = new Map(
    order.adjustmentLines.map(line => [line.itemIndex, line]),
  );
  return {
    orderId: String(order.id),
    adjustmentId: String(order.adjustmentId),
    vendorId: order.vendorId,
    groupId: order.groupId,
    currency: order.currency,
    taxRegime: order.sellerTaxRegime,
    linesRevision: order.linesRevision,
    lines: order.items.map((item, itemIndex) => {
      const line = moved.get(itemIndex);
      return {
        itemIndex,
        quantity: line?.quantity ?? item.quantity,
        lineTotal: line?.lineTotal ?? item.lineTotal,
        taxTreatment: item.taxTreatment,
        ...(line === undefined
          ? {}
          : {
              moved: {
                offeringId: item.offeringId,
                unit: item.saleUnit,
                // The checkout named the line's hold so (ADR 0092 §4).
                reference: holdReferenceOf(order.groupId, item.offeringId),
                from: line.previousQuantity,
              },
            }),
      };
    }),
    ...(order.buyerId === undefined ? {} : { buyerId: order.buyerId }),
    ...(capabilityDigest === undefined ? {} : { capabilityDigest }),
  };
};

/**
 * The order a buyer answers an adjustment on, through their capability — and
 * only the adjustment they were shown: one the seller replaced since names
 * another id, and is refused rather than consented to unseen (ADR 0092 §3).
 */
const proposedForBuyer = (
  orderId: string,
  nonce: string | undefined,
  adjustmentId: string,
) =>
  Effect.gen(function* () {
    const order = yield* (yield* ProductOrderStoreTag).get(orderId);
    if (order === undefined) return yield* new CancelNotAuthorized();
    yield* groupForBuyer(
      order.groupId,
      nonce,
      verifyReceiptCapability,
      new Date(),
    );
    if (
      order.status !== 'awaiting-payment' ||
      order.adjustmentStatus !== 'proposed' ||
      order.adjustmentId !== adjustmentId
    )
      return yield* new NoAdjustmentProposed({ orderId });
    return order;
  });

/**
 * The buyer accepts the adjustment from their receipt (ADR 0092 §3–§4): the
 * flow that applies it is started keyed on the adjustment, so a second click
 * follows the same flow, and its first step is the claim.
 */
export const acceptAdjustmentAsBuyer = (input: {
  readonly orderId: string;
  readonly adjustmentId: string;
  readonly nonce: string | undefined;
  readonly capabilityDigest?: string;
}) =>
  Effect.gen(function* () {
    const order = yield* proposedForBuyer(
      input.orderId,
      input.nonce,
      input.adjustmentId,
    );
    return yield* (yield* FlowStarterTag).start(
      ADJUSTMENT_RECIPE,
      adjustmentInput(order, input.capabilityDigest),
      `adjustment:${String(order.adjustmentId)}`,
    );
  });

/**
 * The buyer rejects it: the order stands as placed, and the seller confirms
 * it as it was or cancels it (ADR 0092 §3).
 */
export const rejectAdjustmentAsBuyer = (input: {
  readonly orderId: string;
  readonly adjustmentId: string;
  readonly nonce: string | undefined;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const order = yield* proposedForBuyer(
      input.orderId,
      input.nonce,
      input.adjustmentId,
    );
    const rejected = yield* (yield* ProductOrderStoreTag).moveAdjustment(
      input.orderId,
      {
        adjustmentId: String(order.adjustmentId),
        from: 'proposed',
        to: 'rejected',
        at: input.now,
      },
    );
    return (
      rejected ?? (yield* new NoAdjustmentProposed({ orderId: input.orderId }))
    );
  });

/**
 * The flow's claim (`order.claim-adjustment`): the proposal becomes the one
 * running, so a seller can no longer replace it nor confirm the payment.
 * Refused when the buyer's answer came too late — the order moved on.
 */
export const claimAdjustment = (input: {
  readonly orderId: string;
  readonly adjustmentId: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const claimed = yield* (yield* ProductOrderStoreTag).moveAdjustment(
      input.orderId,
      {
        adjustmentId: input.adjustmentId,
        from: 'proposed',
        to: 'accepted',
        at: input.now,
      },
    );
    return (
      claimed ?? (yield* new NoAdjustmentProposed({ orderId: input.orderId }))
    );
  });

/**
 * The claim's compensation: a refused resize or rewrite leaves the order as
 * placed and the adjustment `failed`. A compensation is delivered at least
 * once, so one with nothing to undo answers `false`.
 */
export const failAdjustment = (input: {
  readonly orderId: string;
  readonly adjustmentId: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const failed = yield* (yield* ProductOrderStoreTag).moveAdjustment(
      input.orderId,
      {
        adjustmentId: input.adjustmentId,
        from: 'accepted',
        to: 'failed',
        at: input.now,
      },
    );
    return failed !== undefined;
  });

/** An applied line as the coordinator states it. */
const AppliedLineSchema = Schema.Struct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
  lineTotal: Schema.Int,
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
  taxRate: Schema.Int,
});

/** The application's body: what the coordinator taxed. */
export const AdjustmentApplicationBody = Schema.Struct({
  linesRevision: Schema.Int,
  lines: Schema.Array(AppliedLineSchema).check(Schema.isMinLength(1)),
  netAmount: Schema.Int,
  taxAmount: Schema.Int,
  totalAmount: Schema.Int,
});

/**
 * The flow's pivot (`order.apply-adjustment`): rewrite the lines and the
 * document, conditional on the revision they were priced on. Refused when
 * the order no longer waits — an expiry or a withdrawal won.
 */
export const applyAdjustment = (input: {
  readonly orderId: string;
  readonly application: AdjustmentApplication;
}) =>
  Effect.gen(function* () {
    const store = yield* ProductOrderStoreTag;
    const applied = yield* store.applyAdjustment(
      input.orderId,
      input.application,
    );
    if (applied !== undefined) return applied;
    const order = yield* store.get(input.orderId);
    if (order === undefined)
      return yield* new NotFound({ entity: 'product-order' });
    return yield* new AdjustmentClosed({
      orderId: input.orderId,
      standing: order.adjustmentStatus ?? order.status,
    });
  });
