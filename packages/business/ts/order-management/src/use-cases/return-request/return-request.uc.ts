import { permissionForUseCase } from '@entifix/authz';
import { NotFound, useCase } from '@entifix/core';
import {
  FlowNotStarted,
  FlowStarterTag,
} from '@r10c/business-ts-flow-contracts';
import { Effect, Schema } from 'effect';

import type { CheckoutGroup } from '../../entities/checkout-group';
import type { ProductOrder } from '../../entities/product-order';
import {
  ReturnRequest,
  ReturnRequestLine,
} from '../../entities/return-request';
import {
  CancelNotAuthorized,
  OrderNotReturnable,
  ReturnInvalid,
  ReturnRequestDecided,
  ReturnRequestOpen,
  ReturnWindowClosed,
} from '../../failures/order-failures';
import { composeReturnDecisionMail } from '../../notifications/receipt-mail';
import { BuyerNotifierTag } from '../../ports/buyer-notifier';
import {
  CheckoutGroupStoreTag,
  ProductOrderStoreTag,
} from '../../ports/product-order-store';
import { ReturnRequestStoreTag } from '../../ports/return-request-store';
import { verifyReceiptCapability } from '../../values/cancel-capability';
import type { OrderScope } from '../../values/order-scope';
import {
  type ReturnMode,
  ReturnModes,
  ReturnRequestLineSchema,
  ReturnRequestReasons,
} from '../../values/return-request';
import { groupForBuyer } from '../order-flows';
import {
  RecordReturnUC,
  RETURN_RECIPE,
  returnInput,
  ReturnWindow,
} from '../product-return/product-return.uc';

/** What a buyer asks for: which lines, how much of each, and why. */
export const ReturnRequestPayload = Schema.Struct({
  lines: Schema.Array(ReturnRequestLineSchema),
  reason: Schema.Literals(ReturnRequestReasons),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});
export type ReturnRequestPayload = typeof ReturnRequestPayload.Type;

/** What `accept` asks the vendor: how the goods come back. */
export const AcceptReturnRequestPayload = Schema.Struct({
  mode: Schema.Literals(ReturnModes),
});
export type AcceptReturnRequestPayload = typeof AcceptReturnRequestPayload.Type;

/** What `decline` asks the vendor: why, which the buyer is told. */
export const DeclineReturnRequestPayload = Schema.Struct({
  reason: Schema.String.check(Schema.isMaxLength(500)),
});
export type DeclineReturnRequestPayload =
  typeof DeclineReturnRequestPayload.Type;

const OPEN = ['requested'] as const;

/**
 * Accept a buyer's return request
 * ([ADR 0090](../../../../../../docs/adr/0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) §3):
 * name how the goods come back, and start the return. It answers the flow to
 * follow, never its outcome (ADR 0073).
 */
@useCase({
  entity: ReturnRequest,
  key: 'accept',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:return-request.useCases.accept',
  payload: AcceptReturnRequestPayload,
  form: 'return-request-accept',
  availableWhen: { member: 'status', in: OPEN },
  recipe: 'return',
  errors: [
    NotFound,
    ReturnRequestDecided,
    OrderNotReturnable,
    ReturnWindowClosed,
    ReturnInvalid,
    FlowNotStarted,
  ],
})
export class AcceptReturnRequestUC {}

/** Decline a buyer's return request, saying why (ADR 0090 §3). */
@useCase({
  entity: ReturnRequest,
  key: 'decline',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:return-request.useCases.decline',
  payload: DeclineReturnRequestPayload,
  form: 'return-request-decline',
  availableWhen: { member: 'status', in: OPEN },
  errors: [NotFound, ReturnRequestDecided],
})
export class DeclineReturnRequestUC {}

/** The permissions the verbs derive. Import them; never retype a verb. */
export const ACCEPT_RETURN_REQUEST = permissionForUseCase(
  AcceptReturnRequestUC,
);
export const DECLINE_RETURN_REQUEST = permissionForUseCase(
  DeclineReturnRequestUC,
);

/** The reason a return records: the buyer's, and their note. */
const reasonOf = (request: ReturnRequest) =>
  request.note === undefined || request.note.trim() === ''
    ? request.reason
    : `${request.reason}: ${request.note.trim()}`;

/**
 * Validate a buyer's lines against the order as it stands: the same pricing
 * the vendor's verb runs, so a request the return would refuse is refused
 * now, with the same code.
 */
const priced = (
  order: ProductOrder,
  lines: ReadonlyArray<{
    readonly itemIndex: number;
    readonly quantity: number;
  }>,
  reason: string,
  recordedBy: string,
  now: Date,
) =>
  Effect.flatMap(ReturnWindow, window =>
    RecordReturnUC.prepare({
      order,
      payload: { lines, reason },
      recordedBy,
      now,
      windowDays: window.days,
    }),
  );

/**
 * A buyer asking to return lines of a fulfilled order (ADR 0090 §2), with the
 * receipt's capability and no session. One open request per order.
 */
export const requestReturnAsBuyer = (input: {
  readonly orderId: string;
  readonly nonce: string | undefined;
  readonly payload: ReturnRequestPayload;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const orders = yield* ProductOrderStoreTag;
    const order = yield* orders.get(input.orderId);
    if (order === undefined) return yield* new CancelNotAuthorized();
    yield* groupForBuyer(
      order.groupId,
      input.nonce,
      verifyReceiptCapability,
      input.now,
    );
    // Priced as the return would be, which also names each line as sold.
    const asked = yield* priced(
      order,
      input.payload.lines,
      input.payload.reason,
      'buyer',
      input.now,
    );
    const request = new ReturnRequest();
    request.id = globalThis.crypto.randomUUID();
    request.orderId = String(order.id);
    request.orderNumber = order.number;
    request.vendorId = order.vendorId;
    request.groupId = order.groupId;
    request.lines = asked.lines.map(line =>
      Object.assign(new ReturnRequestLine(), {
        itemIndex: line.itemIndex,
        quantity: line.quantity,
        name: line.name,
      }),
    );
    request.reason = input.payload.reason;
    const note = input.payload.note?.trim() ?? '';
    if (note !== '') request.note = note;
    request.requestedAt = input.now;
    const opening = yield* (yield* ReturnRequestStoreTag).open(request);
    if (opening._tag === 'alreadyOpen')
      return yield* new ReturnRequestOpen({ orderId: input.orderId });
    return opening.request;
  });

/** Why a move out of `requested` lost: whatever it now stands at. */
const lost = (requestId: string) =>
  Effect.gen(function* () {
    const now = yield* (yield* ReturnRequestStoreTag).get(requestId);
    return yield* new ReturnRequestDecided({
      requestId,
      standing: String(now?.status),
    });
  });

/** A buyer withdrawing a request still open, with the same capability. */
export const withdrawReturnRequestAsBuyer = (input: {
  readonly requestId: string;
  readonly nonce: string | undefined;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const requests = yield* ReturnRequestStoreTag;
    const request = yield* requests.get(input.requestId);
    if (request === undefined) return yield* new CancelNotAuthorized();
    yield* groupForBuyer(
      request.groupId,
      input.nonce,
      verifyReceiptCapability,
      input.now,
    );
    const withdrawn = yield* requests.decide(input.requestId, {
      status: 'withdrawn',
      at: input.now,
    });
    return withdrawn ?? (yield* lost(input.requestId));
  });

/** A request the caller may decide: the vendor's own, or any for staff. */
const requestFor = (requestId: string, scope: OrderScope) =>
  Effect.gen(function* () {
    const request =
      scope.kind === 'buyer' || scope.kind === 'nothing'
        ? undefined
        : yield* (yield* ReturnRequestStoreTag).get(requestId);
    if (
      request === undefined ||
      (scope.kind === 'vendor' && request.vendorId !== scope.organizationId)
    )
      return yield* new NotFound({ entity: 'return-request' });
    if (request.status !== 'requested')
      return yield* new ReturnRequestDecided({
        requestId,
        standing: request.status,
      });
    return request;
  });

/**
 * Tell the buyer what was decided. Best effort: the decision stands whether
 * or not the mail left, and the receipt shows it either way — so a refused
 * mail is put on the trace rather than failing a decision already written.
 */
const tellBuyer = (
  group: CheckoutGroup | undefined,
  orderNumber: string,
  decision: Parameters<typeof composeReturnDecisionMail>[0]['decision'],
) =>
  Effect.gen(function* () {
    const mail =
      group === undefined
        ? undefined
        : composeReturnDecisionMail({ group, orderNumber, decision });
    if (mail === undefined) return;
    yield* (yield* BuyerNotifierTag)
      .send(mail)
      .pipe(
        Effect.catch(failure =>
          Effect.annotateCurrentSpan(
            'return-request.mail.failure',
            failure.code,
          ),
        ),
      );
  });

/** The return a request starts, named by it (ADR 0090 §3). */
export const returnIdOfRequest = (requestId: string): string =>
  `request-${requestId}`;

/**
 * Accept a request (ADR 0090 §3): price the return on the order as it now
 * stands, take the request first — a conditional move, so two accepts racing
 * leave one — and start the return keyed on the request. A flow that could
 * not be started puts the request back, so the vendor can try again.
 */
export const acceptReturnRequest = (input: {
  readonly requestId: string;
  readonly scope: OrderScope;
  readonly mode: ReturnMode;
  readonly recordedBy: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const requests = yield* ReturnRequestStoreTag;
    const request = yield* requestFor(input.requestId, input.scope);
    const order = yield* (yield* ProductOrderStoreTag).get(request.orderId);
    if (order === undefined)
      return yield* new NotFound({ entity: 'product-order' });
    const productReturn = yield* priced(
      order,
      request.lines,
      reasonOf(request),
      input.recordedBy,
      input.now,
    );
    // Named by the request, as its flow is keyed: an accept retried after a
    // start whose answer was lost names the very return that flow runs, so
    // the request is never left pointing at one nobody claimed.
    productReturn.id = returnIdOfRequest(input.requestId);
    const accepted = yield* requests.decide(input.requestId, {
      status: 'accepted',
      at: input.now,
      mode: input.mode,
      returnId: String(productReturn.id),
    });
    if (accepted === undefined) return yield* lost(input.requestId);
    const started = yield* (yield* FlowStarterTag)
      .start(
        RETURN_RECIPE,
        returnInput(productReturn, order, {
          requestId: input.requestId,
          mode: input.mode,
        }),
        `return-request:${input.requestId}`,
      )
      .pipe(Effect.tapError(() => requests.reopen(input.requestId)));
    yield* tellBuyer(
      yield* (yield* CheckoutGroupStoreTag).get(request.groupId),
      request.orderNumber,
      { status: 'accepted', mode: input.mode },
    );
    return started;
  });

/** Decline a request, telling the buyer why (ADR 0090 §3). */
export const declineReturnRequest = (input: {
  readonly requestId: string;
  readonly scope: OrderScope;
  readonly reason: string;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const requests = yield* ReturnRequestStoreTag;
    const request = yield* requestFor(input.requestId, input.scope);
    const reason = input.reason.trim();
    const declined = yield* requests.decide(input.requestId, {
      status: 'declined',
      at: input.now,
      ...(reason === '' ? {} : { declineReason: reason }),
    });
    if (declined === undefined) return yield* lost(input.requestId);
    yield* tellBuyer(
      yield* (yield* CheckoutGroupStoreTag).get(request.groupId),
      request.orderNumber,
      { status: 'declined', reason },
    );
    return declined;
  });
