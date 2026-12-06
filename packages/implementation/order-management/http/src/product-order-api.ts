import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  IdempotencyKeyTag,
  RequestPrincipalTag,
  verbEndpoint,
} from '@entifix/business';
import {
  type BinaryBody,
  type BinaryReply,
  binaryResponse,
  defineEndpoint,
  DuplicateKey,
  type EntifixEnvelopeLink,
  entityKey,
  implement,
  Invalid,
  JsonBody,
  makeEntityEnvelope,
  makeEnvelope,
  NotFound,
  openStruct,
  StaleRevision,
  Unavailable,
} from '@entifix/core';
import { InvalidBody, readStepRecord } from '@r10c/business-ts-common';
import {
  type FlowAccepted,
  FlowNotStarted,
} from '@r10c/business-ts-flow-contracts';
import {
  acceptAdjustmentAsBuyer,
  acceptReturnRequest,
  type AcceptReturnRequestPayload,
  AcceptReturnRequestUC,
  adjustLines,
  type AdjustLinesPayload,
  AdjustLinesUC,
  AdjustmentApplicationBody,
  AdjustmentClosed,
  applyAdjustment,
  attachEvidenceAsBuyer,
  attachEvidenceAsVendor,
  AttachPaymentEvidenceUC,
  awaitPayment,
  buyerReceipt,
  CancelNotAuthorized,
  cancelOrderAsBuyer,
  cancelOrderAsStaff,
  CancelProductOrderUC,
  CancelWindowSeconds,
  CheckoutGroup,
  checkoutGroupNarrowing,
  CheckoutGroupStoreTag,
  claimAdjustment,
  claimReturn,
  confirmPayment,
  ConfirmPaymentUC,
  declineReturnRequest,
  type DeclineReturnRequestPayload,
  DeclineReturnRequestUC,
  type EvidenceFile,
  evidenceForBuyer,
  evidenceForStaff,
  EvidenceLimitReached,
  EvidenceTooLarge,
  EvidenceTypeRefused,
  failAdjustment,
  moveOrder,
  NoAdjustmentProposed,
  openGroup,
  openReceiptAccess,
  OpenReceiptUC,
  type OrderGuide,
  orderNarrowing,
  OrderNotAwaitingPayment,
  OrderNotCancellable,
  OrderNotRatable,
  OrderNotReturnable,
  OrderNotTransitionable,
  orderScopeFor,
  type PaymentConfirmationPayload,
  type PaymentEvidence,
  PaymentEvidenceBody,
  type PaymentLinkPayload,
  PaymentLinkProvidersTag,
  PaymentPending,
  placeOrder,
  ProductOrder,
  ProductOrderStoreTag,
  ProductReturn,
  rateOrderAsBuyer,
  RateOrderPayload,
  RatingLineUnknown,
  ReceiptDays,
  RecordReturnUC,
  redeemAccess,
  rejectAdjustmentAsBuyer,
  releaseReturn,
  requestReturnAsBuyer,
  ReturnClaimPayload,
  ReturnInvalid,
  returnNarrowing,
  returnOrderAsStaff,
  type ReturnPayload,
  ReturnRequest,
  ReturnRequestDecided,
  returnRequestNarrowing,
  ReturnRequestOpen,
  ReturnRequestPayload,
  ReturnRequestStoreTag,
  ReturnStale,
  ReturnWindowClosed,
  sendAccessLink,
  SendAccessLinkUC,
  sendReceiptMail,
  setPaymentLink,
  SetPaymentLinkUC,
  settleReturn,
  withdrawReturnRequestAsBuyer,
} from '@r10c/business-ts-order-management';
import { Effect, Option, Schema } from 'effect';

const KEY = entityKey(ProductOrder, 'product-order');
const BASE = `/api/${KEY}` as const;
const GROUP_KEY = entityKey(CheckoutGroup, 'checkout-group');
const GROUP_BASE = `/api/${GROUP_KEY}` as const;

/** The `Idempotency-Key` a crossing write is claimed on, in its unit of work. */
const commandId = Effect.map(
  Effect.serviceOption(IdempotencyKeyTag),
  Option.getOrUndefined,
);

const orderNotFound = new NotFound({ entity: KEY });

/** The record's own links: a participant's answer is read by a coordinator. */
const recordLinks = (orderId: string): EntifixEnvelopeLink[] => [
  { rel: 'self', href: `${BASE}/${orderId}`, method: 'GET' },
  { rel: 'list', href: BASE, method: 'GET' },
];

const envelopeOf = (order: ProductOrder, links: EntifixEnvelopeLink[]) =>
  makeEntityEnvelope(ProductOrder, order, links);

/** A started cancellation's answer: the flow to follow (ADR 0073). */
const acceptedEnvelope = (accepted: FlowAccepted) =>
  makeEnvelope('flowAccepted', KEY, accepted);

/** The id every entity verb is bound to; the path always carries it. */
const idOf = (request: EntityApiRequest) => request.params?.id as string;

/** A string member of a body, or `undefined` for anything else. */
const stringOf = (body: unknown, member: string) => {
  const value = (body as Record<string, unknown> | undefined)?.[member];
  return typeof value === 'string' ? value : undefined;
};

/**
 * Who a staff verb was performed by: the party behind the session, or its
 * user id for an account with no party record.
 */
const actorOf = (context: EntityApiContext) => {
  const principal = principalOf(context);
  return principal.partyId ?? String(principal.userId);
};

/** A verb's permission guard admits nobody without a verified principal. */
const principalOf = (context: EntityApiContext) =>
  context.principal as NonNullable<EntityApiContext['principal']>;

/** The lines a write carried, as sent — before a line's vendor is dropped. */
const rawLinesOf = (payload: unknown): readonly unknown[] => {
  const items = (payload as { items?: unknown } | undefined)?.items;
  return Array.isArray(items) ? items : [];
};

/**
 * order-service's vendor orders. The reads are narrowed to the caller (ADR
 * 0053): an operator reads every order, a vendor their own, a buyer theirs,
 * and anybody else an empty page.
 *
 * ⚠️ **Three credentials on one surface, and each endpoint takes exactly one.**
 * Placing and compensating take a crossing token, because the buyer behind a
 * checkout holds no grant over the receipt written on their behalf; `cancel`
 * takes a session and the permission its own `@useCase()` derives; a buyer's
 * cancellation takes the nonce from their receipt.
 *
 * `DELETE` is a **compensation**, not a customer-facing cancel: it undoes a
 * step that should not have happened.
 */
export const productOrderApi = defineEntityApi(ProductOrder, KEY, {
  verbs: ['list', 'get', 'create', 'delete'],
  guard: {
    read: { kind: 'permission' },
    write: { kind: 'crossing', organization: false },
  },
  narrowing: orderNarrowing,
  override: {
    // A flow step: the order's members, flat, beside the group the flow bound.
    create: {
      idempotent: 'unit',
      payload: JsonBody,
      errors: [InvalidBody, Invalid, DuplicateKey, StaleRevision, NotFound],
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        Effect.gen(function* () {
          const order = yield* readStepRecord(ProductOrder, request.payload);
          const placement = yield* placeOrder({
            order,
            rawLines: rawLinesOf(request.payload),
            commandId: yield* commandId,
          });
          // The flow binds two keys from this answer, and a step providing
          // more than one is answered each by its own name: the shipment the
          // flow opens next quotes the number (ADR 0076 §3).
          return {
            ...envelopeOf(
              placement.order,
              context.links.record(String(placement.order.id)),
            ),
            orderId: String(placement.order.id),
            orderNumber: placement.order.number,
          };
        }),
    },
    // Remembered at the edge: removing an order claims nothing in its write.
    delete: {
      idempotent: 'edge',
      handler: (request: EntityApiRequest) =>
        Effect.gen(function* () {
          const orderId = idOf(request);
          const store = yield* ProductOrderStoreTag;
          const removed = yield* store.remove(orderId);
          return { id: orderId, outcome: removed ? 'deleted' : 'not-found' };
        }),
    },
  },
  useCases: [
    // Answered `202` with the cancellation to follow, never its outcome.
    verbEndpoint(CancelProductOrderUC, {
      guard: { kind: 'permission' },
      accepted: true,
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        cancelOrderAsStaff({
          orderId: idOf(request),
          scope: orderScopeFor(context.principal ?? {}),
        }).pipe(Effect.map(acceptedEnvelope)),
    }),
    // Goods back on a fulfilled order (ADR 0089): priced here, against the
    // order as read, and answered `202` with the return flow to follow.
    // Remembered at the edge, so a double submit starts one flow.
    verbEndpoint(RecordReturnUC, {
      guard: { kind: 'permission' },
      accepted: true,
      idempotent: 'edge',
      errors: [OrderNotReturnable, ReturnWindowClosed, ReturnInvalid],
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        returnOrderAsStaff({
          orderId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          payload: request.payload as ReturnPayload,
          recordedBy: actorOf(context),
          now: new Date(),
        }).pipe(Effect.map(acceptedEnvelope)),
    }),
    // A payment-link order's two staff verbs (ADR 0081 §4, §10). Each is one
    // conditional write on `awaiting-payment`, answered with the order as it
    // moved: the decision is made at that write, and the checkout waiting on
    // a confirmation carries on by the event it announces.
    //
    // Remembered at the edge by `Idempotency-Key`: a seller's retried
    // confirmation is answered with the first one's order, `paid`, rather than
    // refused as no longer awaiting payment (#667).
    verbEndpoint(ConfirmPaymentUC, {
      guard: { kind: 'permission' },
      idempotent: 'edge',
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        confirmPayment({
          orderId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          payload: request.payload as PaymentConfirmationPayload,
          confirmedBy: actorOf(context),
        }).pipe(
          Effect.map(order =>
            envelopeOf(order, context.links.record(idOf(request))),
          ),
        ),
    }),
    verbEndpoint(SetPaymentLinkUC, {
      guard: { kind: 'permission' },
      idempotent: 'edge',
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        setPaymentLink({
          orderId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          payload: request.payload as PaymentLinkPayload,
          setBy: actorOf(context),
        }).pipe(
          Effect.map(order =>
            envelopeOf(order, context.links.record(idOf(request))),
          ),
        ),
    }),
    // ADR 0081 §6: the seller's attach, through the vendor narrowing. Not
    // remembered at the edge: the same file attached twice answers the first
    // attachment by its digest, and a body this size is not one to replay.
    verbEndpoint(AttachPaymentEvidenceUC, {
      guard: { kind: 'permission' },
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        attachEvidenceAsVendor({
          orderId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          bytes: (request.payload as BinaryBody).bytes,
        }).pipe(
          Effect.map(order =>
            envelopeOf(order, context.links.record(idOf(request))),
          ),
        ),
    }),
    // A measured line adjusted before payment (ADR 0092 §2): priced here on
    // the placed terms and proposed, answered with the order as it stands.
    // Remembered at the edge, so a double submit proposes once.
    verbEndpoint(AdjustLinesUC, {
      guard: { kind: 'permission' },
      idempotent: 'edge',
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        adjustLines({
          orderId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          payload: request.payload as AdjustLinesPayload,
          proposedBy: actorOf(context),
          now: new Date(),
        }).pipe(
          Effect.map(order =>
            envelopeOf(order, context.links.record(idOf(request))),
          ),
        ),
    }),
  ],
});

/**
 * The buyer's checkout groups — the receipt across sellers. The reads are
 * narrowed: an operator reads every group, a buyer theirs, **a vendor none**.
 * Opening and its compensation take a crossing token; the group's id is the
 * checkout flow's, handed in by the flow (ADR 0069).
 */
export const checkoutGroupApi = defineEntityApi(CheckoutGroup, GROUP_KEY, {
  verbs: ['list', 'get', 'create', 'delete'],
  guard: {
    read: { kind: 'permission' },
    write: { kind: 'crossing', organization: false },
  },
  narrowing: checkoutGroupNarrowing,
  override: {
    // A flow step: the group's members, flat.
    create: {
      idempotent: 'unit',
      payload: JsonBody,
      errors: [InvalidBody, Invalid, DuplicateKey, StaleRevision],
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        Effect.gen(function* () {
          // The contact travels nested, as the buyer gave it; the group
          // stores it as one checked row, so it is read apart.
          const { contact, ...members } = request.payload as Record<
            string,
            unknown
          >;
          const group = yield* readStepRecord(CheckoutGroup, members);
          const opening = yield* openGroup({
            group,
            contact,
            commandId: yield* commandId,
            cancelWindowSeconds: yield* CancelWindowSeconds,
            receiptDays: yield* ReceiptDays,
          });
          return makeEntityEnvelope(
            CheckoutGroup,
            opening.group,
            context.links.record(String(opening.group.id)),
          );
        }),
    },
    delete: {
      idempotent: 'edge',
      handler: (request: EntityApiRequest) =>
        Effect.gen(function* () {
          const groupId = idOf(request);
          const groups = yield* CheckoutGroupStoreTag;
          const removed = yield* groups.remove(groupId);
          return { id: groupId, outcome: removed ? 'deleted' : 'not-found' };
        }),
    },
  },
  useCases: [
    // Mi cuenta opening a receipt (#826): the buyer's own session proves the
    // group is theirs, and the answer is a one-time access token the
    // storefront redeems at once — so the receipt keeps its one credential.
    // The token is in the body only, never in a log.
    verbEndpoint(OpenReceiptUC, {
      guard: { kind: 'permission' },
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        openReceiptAccess({
          groupId: idOf(request),
          partyId: principalOf(context).partyId,
        }),
    }),
    // "Find my order" (ADR 0076 §6): reached only through the storefront,
    // whose own crossing token alone opens it — never a session, never the
    // coordinator's token. Always `202`, the same body whatever matched.
    verbEndpoint(SendAccessLinkUC, {
      guard: { kind: 'crossing', organization: false, caller: 'storefront' },
      accepted: true,
      handler: (request: EntityApiRequest) =>
        sendAccessLink({
          number: stringOf(request.payload, 'number'),
          email: stringOf(request.payload, 'email'),
        }),
    }),
  ],
});

const crossing = {
  kind: 'crossing',
  permission: 'order-management:product-order:write',
  organization: false,
} as const;

const params = { id: Schema.String };

/**
 * `POST /:id/buyer-cancellation` — a buyer cancelling one vendor order with
 * the capability their receipt carried — the group's — and **no session at
 * all**: the group stores the nonce's digest, so the record is the authority.
 */
const buyerCancellation = defineEndpoint({
  name: 'buyer-cancellation',
  method: 'POST',
  path: `${BASE}/:id/buyer-cancellation`,
  params,
  payload: JsonBody,
  success: JsonBody,
  errors: [
    CancelNotAuthorized,
    PaymentPending,
    OrderNotCancellable,
    FlowNotStarted,
  ],
  guard: { kind: 'public' },
  accepted: true,
});

/**
 * `GET /api/payment-link-provider` — the providers a seller may name when
 * setting a link: the configured dictionary, public facts only (ADR 0081
 * §10). Read by whoever may read orders, which is whoever sets a link.
 */
const paymentLinkProviders = defineEndpoint({
  name: 'payment-link-providers',
  method: 'GET',
  path: '/api/payment-link-provider',
  success: Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        name: Schema.String,
        hosts: Schema.Array(Schema.String),
      }),
    ),
  }),
  errors: [],
  guard: {
    kind: 'permission',
    permission: 'order-management:product-order:read',
  },
});

const evidenceParams = { id: Schema.String, evidenceId: Schema.String };

/** The receipt errors every attach answers, whoever attaches. */
const EVIDENCE_ERRORS = [
  OrderNotAwaitingPayment,
  EvidenceTypeRefused,
  EvidenceTooLarge,
  EvidenceLimitReached,
] as const;

/**
 * `POST /:id/buyer-payment-evidence` — the buyer attaches a payment receipt
 * by the capability their receipt carries, in `x-cancel-nonce`, and **no
 * session** (ADR 0081 §6). The body is the file itself.
 */
const buyerEvidenceAttach = defineEndpoint({
  name: 'buyer-payment-evidence',
  method: 'POST',
  path: `${BASE}/:id/buyer-payment-evidence`,
  params,
  headers: Schema.Record(Schema.String, Schema.String),
  payload: PaymentEvidenceBody,
  success: JsonBody,
  errors: [CancelNotAuthorized, NotFound, ...EVIDENCE_ERRORS],
  guard: { kind: 'public' },
});

/** `GET /:id/buyer-payment-evidence/:evidenceId` — the buyer reads one back. */
const buyerEvidenceRead = defineEndpoint({
  name: 'buyer-payment-evidence-file',
  method: 'GET',
  path: `${BASE}/:id/buyer-payment-evidence/:evidenceId`,
  params: evidenceParams,
  headers: Schema.Record(Schema.String, Schema.String),
  success: binaryResponse(),
  errors: [CancelNotAuthorized, NotFound],
  guard: { kind: 'public' },
});

/**
 * `GET /:id/payment-evidence/:evidenceId` — the seller or an operator reads
 * one, narrowed as every order read is.
 */
const staffEvidenceRead = defineEndpoint({
  name: 'payment-evidence-file',
  method: 'GET',
  path: `${BASE}/:id/payment-evidence/:evidenceId`,
  params: evidenceParams,
  success: binaryResponse(),
  errors: [NotFound],
  guard: {
    kind: 'permission',
    permission: 'order-management:product-order:read',
  },
});

/**
 * A receipt served as a file only the credentials above may read (ADR 0081
 * §7): the sniffed type, never sniffed again by the browser; a sandbox, so
 * nothing in it runs; never cached; and a PDF saved rather than opened in the
 * page.
 */
const servedEvidence = (file: EvidenceFile): BinaryReply => ({
  bytes: file.bytes,
  contentType: file.contentType,
  headers: {
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'sandbox',
    'cache-control': 'private, no-store',
    ...(file.contentType === 'application/pdf'
      ? { 'content-disposition': 'attachment; filename="comprobante.pdf"' }
      : {}),
  },
});

/** What a buyer is told of their receipts: the facts, never the keys. */
const evidenceFacts = (evidence: readonly PaymentEvidence[]) =>
  evidence.map(entry => ({
    id: entry.id,
    contentType: entry.contentType,
    byteSize: entry.byteSize,
    attachedBy: entry.attachedBy,
    attachedAt: entry.attachedAt,
    kept: entry.objectKey !== undefined,
  }));

/** The body of an order withdrawn while it waited for a payment link. */
const withdrawnEnvelope = (order: ProductOrder) => envelopeOf(order, []);

/**
 * `GET /api/checkout-group/:id/buyer-receipt` — the buyer's receipt read back
 * by the same capability, in the `x-cancel-nonce` header and never the query
 * string, with no session: the group and every vendor order in it. What a
 * storefront that waited on a flow reads once it completed, knowing only the
 * flow's id — the group's.
 */
const buyerReceiptRead = defineEndpoint({
  name: 'buyer-receipt',
  method: 'GET',
  path: `${GROUP_BASE}/:id/buyer-receipt`,
  params,
  headers: Schema.Record(Schema.String, Schema.String),
  success: JsonBody,
  errors: [CancelNotAuthorized],
  guard: { kind: 'public' },
});

/**
 * `POST /api/checkout-group/access` — redeem a mailed one-time access link
 * (ADR 0076 §6). The body carries the link's token and the digest of the
 * nonce the storefront just minted; one conditional write swaps that digest
 * in for the group's capability and spends the link. **The token and no
 * session**, as `buyer-cancellation` takes the nonce: answers the group's id,
 * which the storefront then reads the receipt back from with its new nonce.
 */
const accessRedemption = defineEndpoint({
  name: 'access-redemption',
  method: 'POST',
  path: `${GROUP_BASE}/access`,
  payload: JsonBody,
  success: Schema.Struct({ id: Schema.String }),
  errors: [CancelNotAuthorized],
  guard: { kind: 'public' },
});

/**
 * `POST /api/checkout-group/:id/receipt-mail` — the checkout's last step
 * (`order.notify-buyer`): mail the buyer their receipt with a fresh one-time
 * access link (ADR 0076 §6). A crossing, on its own narrow permission;
 * remembered at the edge, so a redelivery of one command does not mail twice,
 * while a retry after a failed send — a new command — draws a new link.
 *
 * ⚠️ Its answer is a step outcome and lands in the journal: it carries no
 * token.
 */
const receiptMail = defineEndpoint({
  name: 'receipt-mail',
  method: 'POST',
  path: `${GROUP_BASE}/:id/receipt-mail`,
  params,
  success: Schema.Struct({
    id: Schema.String,
    outcome: Schema.Literals(['sent', 'no-contact', 'receipt-closed']),
  }),
  errors: [NotFound, Unavailable],
  guard: {
    kind: 'crossing',
    permission: 'order-management:checkout-group:send-receipt',
    organization: false,
  },
  idempotent: 'edge',
});

/**
 * The group as its buyer reads it back: everything but the access link's
 * members, which say when a link went out and which digest opens it — the
 * receipt has no use for either, so it never carries them.
 */
const receiptGroup = (group: CheckoutGroup) => {
  const envelope = makeEntityEnvelope(CheckoutGroup, group, []);
  const {
    accessDigest: _digest,
    accessExpiresAt: _expires,
    accessSentAt: _sent,
    ...data
  } = envelope.data as Record<string, unknown>;
  return { ...envelope, data };
};

/**
 * `POST /:id/cancelling` — the cancellation's concurrency claim,
 * `paid | confirmed → cancelling`.
 *
 * ⚠️ `/cancelling` and `/cancel` look alike and are not the same thing: this
 * one is dispatched by the coordinator behind a crossing guard; the other is
 * the verb a person reaches.
 */
const claimCancellation = defineEndpoint({
  name: 'claim-cancellation',
  method: 'POST',
  path: `${BASE}/:id/cancelling`,
  params,
  success: JsonBody,
  errors: [NotFound, OrderNotCancellable],
  guard: crossing,
  idempotent: 'unit',
});

/** `DELETE /:id/cancelling` — the claim's compensation, `200` either way. */
const releaseCancellation = defineEndpoint({
  name: 'release-cancellation',
  method: 'DELETE',
  path: `${BASE}/:id/cancelling`,
  params,
  success: Schema.Struct({
    id: Schema.String,
    outcome: Schema.Literals(['released', 'not-claimed']),
  }),
  errors: [],
  guard: crossing,
  idempotent: 'edge',
});

const MOVE_ERRORS = [NotFound, OrderNotTransitionable];

/** `POST /:id/confirmed` — the checkout committed: card paid, or COD agreed. */
const confirmed = defineEndpoint({
  name: 'confirmed',
  method: 'POST',
  path: `${BASE}/:id/confirmed`,
  params,
  success: JsonBody,
  errors: MOVE_ERRORS,
  guard: crossing,
  idempotent: 'unit',
});

/**
 * `POST /:id/awaiting-payment {paymentWindowMs}` — a payment-link order's
 * commit point: `pending → awaiting-payment`, stamped to stop waiting at the
 * window the coordinator states (ADR 0081 §3).
 */
const awaitingPayment = defineEndpoint({
  name: 'awaiting-payment',
  method: 'POST',
  path: `${BASE}/:id/awaiting-payment`,
  params,
  payload: JsonBody,
  success: JsonBody,
  errors: [...MOVE_ERRORS, InvalidBody],
  guard: crossing,
  idempotent: 'unit',
});

/**
 * `POST /:id/dispatched` — the shipment left with a courier, with the guide it
 * left with; a counter sale hands the goods over and names none
 * (ADR 0081 §11).
 */
const dispatched = defineEndpoint({
  name: 'dispatched',
  method: 'POST',
  path: `${BASE}/:id/dispatched`,
  params,
  payload: Schema.optional(
    openStruct({
      courierName: Schema.optional(Schema.String),
      trackingNumber: Schema.optional(Schema.String),
      trackingUrl: Schema.optional(Schema.String),
    }),
  ),
  success: JsonBody,
  errors: MOVE_ERRORS,
  guard: crossing,
  idempotent: 'unit',
});

/**
 * `POST /:id/closed {outcome}` — the last step of whichever flow ends an
 * order: `fulfilled` on delivery; `cancelled` settles a cancellation's claim,
 * or closes a parcel refused or returned. Either cancelled close announces
 * `order.cancelled`.
 */
const closed = defineEndpoint({
  name: 'closed',
  method: 'POST',
  path: `${BASE}/:id/closed`,
  params,
  payload: Schema.Struct({
    outcome: Schema.Literals(['fulfilled', 'cancelled']),
  }),
  success: JsonBody,
  errors: MOVE_ERRORS,
  guard: crossing,
  idempotent: 'unit',
});

/**
 * The guide a dispatch step carried, or none: a counter sale's hand-over, or
 * a body that names no tracking number.
 */
const guideOf = (
  payload:
    | {
        readonly courierName?: string | undefined;
        readonly trackingNumber?: string | undefined;
        readonly trackingUrl?: string | undefined;
      }
    | undefined,
): OrderGuide | undefined =>
  payload?.trackingNumber === undefined || payload.trackingNumber === ''
    ? undefined
    : {
        courierName: payload.courierName ?? '',
        trackingNumber: payload.trackingNumber,
        trackingUrl: payload.trackingUrl ?? '',
      };

/** Read an order back for a transition that did not move it. */
const answerWithOrder = (orderId: string) =>
  Effect.gen(function* () {
    const store = yield* ProductOrderStoreTag;
    const order = yield* store.get(orderId);
    if (order === undefined) return yield* orderNotFound;
    return envelopeOf(order, recordLinks(orderId));
  });

/** One crossing move, answered with the order it moved. */
const answerMove = (
  orderId: string,
  transition:
    'confirm' | 'mark-dispatched' | 'close-fulfilled' | 'close-cancelled',
  guide?: OrderGuide,
) =>
  Effect.gen(function* () {
    const order = yield* moveOrder({
      orderId,
      transition,
      commandId: yield* commandId,
      ...(guide === undefined ? {} : { guide }),
    });
    return envelopeOf(order, recordLinks(orderId));
  });

/**
 * The buyer's cancellation and receipt, and the flows' crossing steps on an
 * order. `NotClaimable` never leaves the claim: a coordinator reads it as the
 * order having moved past cancelling, which is what it answers.
 */
const RETURN_KEY = entityKey(ProductReturn, 'product-return');
const RETURN_BASE = `/api/${RETURN_KEY}` as const;

const returnEnvelopeOf = (productReturn: ProductReturn) =>
  makeEntityEnvelope(ProductReturn, productReturn, [
    {
      rel: 'self',
      href: `${RETURN_BASE}/${String(productReturn.id)}`,
      method: 'GET',
    },
  ]);

/**
 * A vendor's returns, read-only (ADR 0089): narrowed as orders are — a
 * vendor their own, an operator every one, anybody else none. Only the
 * return flow writes one, through the three crossings below.
 */
export const productReturnApi = defineEntityApi(ProductReturn, RETURN_KEY, {
  verbs: ['list', 'get'],
  guard: { kind: 'permission' },
  narrowing: returnNarrowing,
});

/**
 * `POST /api/product-return` — the return flow's claim: holds the lines and
 * writes the return `pending`, or refuses `orderNotReturnable` or
 * `returnStale`. A crossing, like every move the order's flows make.
 */
const returnClaim = defineEndpoint({
  name: 'return-claim',
  method: 'POST',
  path: RETURN_BASE,
  payload: ReturnClaimPayload,
  success: JsonBody,
  errors: [NotFound, OrderNotReturnable, ReturnStale],
  guard: crossing,
  idempotent: 'unit',
});

/** `DELETE /api/product-return/:id` — the claim's compensation, `200` either way. */
const returnRelease = defineEndpoint({
  name: 'return-release',
  method: 'DELETE',
  path: `${RETURN_BASE}/:id`,
  params,
  success: Schema.Struct({
    id: Schema.String,
    outcome: Schema.Literals(['released', 'not-claimed']),
  }),
  errors: [],
  guard: crossing,
  idempotent: 'edge',
});

/** `POST /api/product-return/:id/settlement` — after the refund, announcing `order.returned`. */
const returnSettlement = defineEndpoint({
  name: 'return-settlement',
  method: 'POST',
  path: `${RETURN_BASE}/:id/settlement`,
  params,
  success: JsonBody,
  errors: [NotFound],
  guard: crossing,
  idempotent: 'unit',
});

const REQUEST_KEY = entityKey(ReturnRequest, 'return-request');
const REQUEST_BASE = `/api/${REQUEST_KEY}` as const;

const requestEnvelope = (request: ReturnRequest) =>
  makeEntityEnvelope(ReturnRequest, request, [
    {
      rel: 'self',
      href: `${REQUEST_BASE}/${String(request.id)}`,
      method: 'GET',
    },
  ]);

/**
 * A buyer's return requests (ADR 0090), narrowed as returns are — a vendor
 * their own, an operator every one. Written by the buyer's two routes below
 * and the vendor's two verbs, never by a save.
 */
export const returnRequestApi = defineEntityApi(ReturnRequest, REQUEST_KEY, {
  verbs: ['list', 'get'],
  guard: { kind: 'permission' },
  narrowing: returnRequestNarrowing,
  useCases: [
    // Answered `202` with the return flow to follow; remembered at the edge,
    // so a double submit starts one flow — and the flow is keyed on the
    // request besides.
    verbEndpoint(AcceptReturnRequestUC, {
      guard: { kind: 'permission' },
      accepted: true,
      idempotent: 'edge',
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        acceptReturnRequest({
          requestId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          mode: (request.payload as AcceptReturnRequestPayload).mode,
          recordedBy: actorOf(context),
          now: new Date(),
        }).pipe(Effect.map(acceptedEnvelope)),
    }),
    verbEndpoint(DeclineReturnRequestUC, {
      guard: { kind: 'permission' },
      idempotent: 'edge',
      handler: (request: EntityApiRequest, context: EntityApiContext) =>
        declineReturnRequest({
          requestId: idOf(request),
          scope: orderScopeFor(principalOf(context)),
          reason: (request.payload as DeclineReturnRequestPayload).reason,
          now: new Date(),
        }).pipe(Effect.map(requestEnvelope)),
    }),
  ],
});

/** What a buyer's request carries: the receipt's nonce, and what they ask. */
const BuyerReturnRequestBody = Schema.Struct({
  ...ReturnRequestPayload.fields,
  cancelNonce: Schema.optional(Schema.String),
});

/**
 * `POST /api/product-order/:id/buyer-return-request` — a buyer asking to
 * return lines of a fulfilled order with the receipt's capability and **no
 * session**, as `buyer-cancellation` does (ADR 0090 §2).
 */
const buyerReturnRequest = defineEndpoint({
  name: 'buyer-return-request',
  method: 'POST',
  path: `${BASE}/:id/buyer-return-request`,
  params,
  payload: BuyerReturnRequestBody,
  success: JsonBody,
  errors: [
    CancelNotAuthorized,
    OrderNotReturnable,
    ReturnWindowClosed,
    ReturnInvalid,
    ReturnRequestOpen,
  ],
  guard: { kind: 'public' },
});

/** What a buyer's rating carries: the receipt's nonce, and the stars. */
const BuyerRatingBody = Schema.Struct({
  ...RateOrderPayload.fields,
  cancelNonce: Schema.optional(Schema.String),
});

/**
 * `POST /api/product-order/:id/buyer-rating` — a buyer rating the products
 * of a fulfilled order with the receipt's capability and **no session**, as
 * a return request is asked (ADR 0094). Rating a line again replaces it.
 */
const buyerRating = defineEndpoint({
  name: 'buyer-rating',
  method: 'POST',
  path: `${BASE}/:id/buyer-rating`,
  params,
  payload: BuyerRatingBody,
  success: Schema.Struct({
    ratings: Schema.Array(
      Schema.Struct({ offeringId: Schema.String, stars: Schema.Number }),
    ),
  }),
  errors: [CancelNotAuthorized, OrderNotRatable, RatingLineUnknown],
  guard: { kind: 'public' },
});

/** `POST /api/return-request/:id/buyer-withdrawal` — the same capability, taking it back. */
const buyerReturnWithdrawal = defineEndpoint({
  name: 'buyer-return-withdrawal',
  method: 'POST',
  path: `${REQUEST_BASE}/:id/buyer-withdrawal`,
  params,
  payload: JsonBody,
  success: JsonBody,
  errors: [CancelNotAuthorized, ReturnRequestDecided],
  guard: { kind: 'public' },
});

/** What a buyer answers an adjustment with: the receipt's capability. */
const BuyerAdjustmentBody = Schema.Struct({
  cancelNonce: Schema.String,
  /** The adjustment the buyer was shown, and answers (ADR 0092 §3). */
  adjustmentId: Schema.NonEmptyString,
  capabilityDigest: Schema.optional(Schema.String),
});

/**
 * `POST /:id/buyer-adjustment-acceptance` — the buyer accepts the seller's
 * adjustment with the receipt's capability and **no session**, answered `202`
 * with the adjustment flow to follow (ADR 0092 §3–§4).
 */
const buyerAdjustmentAcceptance = defineEndpoint({
  name: 'buyer-adjustment-acceptance',
  method: 'POST',
  path: `${BASE}/:id/buyer-adjustment-acceptance`,
  params,
  payload: BuyerAdjustmentBody,
  success: JsonBody,
  errors: [CancelNotAuthorized, NoAdjustmentProposed, FlowNotStarted],
  guard: { kind: 'public' },
  accepted: true,
});

/** `POST /:id/buyer-adjustment-rejection` — the same capability, saying no. */
const buyerAdjustmentRejection = defineEndpoint({
  name: 'buyer-adjustment-rejection',
  method: 'POST',
  path: `${BASE}/:id/buyer-adjustment-rejection`,
  params,
  payload: BuyerAdjustmentBody,
  success: JsonBody,
  errors: [CancelNotAuthorized, NoAdjustmentProposed],
  guard: { kind: 'public' },
});

const adjustmentParams = { id: Schema.String, adjustmentId: Schema.String };

/**
 * `POST /:id/adjustment/:adjustmentId/claim` — the adjustment flow's claim,
 * `proposed → accepted`. A crossing, like every move an order's flow makes.
 */
const adjustmentClaim = defineEndpoint({
  name: 'adjustment-claim',
  method: 'POST',
  path: `${BASE}/:id/adjustment/:adjustmentId/claim`,
  params: adjustmentParams,
  success: JsonBody,
  errors: [NoAdjustmentProposed],
  guard: crossing,
  idempotent: 'edge',
});

/** `DELETE /:id/adjustment/:adjustmentId/claim` — its compensation, `200` either way. */
const adjustmentFailure = defineEndpoint({
  name: 'adjustment-failure',
  method: 'DELETE',
  path: `${BASE}/:id/adjustment/:adjustmentId/claim`,
  params: adjustmentParams,
  success: Schema.Struct({
    id: Schema.String,
    outcome: Schema.Literals(['failed', 'not-claimed']),
  }),
  errors: [],
  guard: crossing,
  idempotent: 'edge',
});

/**
 * `POST /:id/adjustment/:adjustmentId/application` — the adjustment's commit
 * point: the lines and the document as the coordinator taxed them, announcing
 * `order.adjusted` (ADR 0092 §4).
 */
const adjustmentApplication = defineEndpoint({
  name: 'adjustment-application',
  method: 'POST',
  path: `${BASE}/:id/adjustment/:adjustmentId/application`,
  params: adjustmentParams,
  payload: AdjustmentApplicationBody,
  success: JsonBody,
  errors: [NotFound, AdjustmentClosed],
  guard: crossing,
  idempotent: 'edge',
});

export const productOrderEndpoints = [
  implement(buyerCancellation, ({ params: { id }, payload }) =>
    cancelOrderAsBuyer({
      orderId: id,
      nonce: stringOf(payload, 'cancelNonce'),
      capabilityDigest: stringOf(payload, 'capabilityDigest'),
    }).pipe(
      // A cancellation started is a flow to follow; an order that only waited
      // for its payment link is withdrawn on the spot (ADR 0081 §4).
      Effect.map(answer =>
        answer._tag === 'withdrawn'
          ? withdrawnEnvelope(answer.order)
          : acceptedEnvelope(answer.accepted),
      ),
    ),
  ),
  implement(buyerReceiptRead, ({ params: { id }, headers }) =>
    Effect.gen(function* () {
      const { group, orders } = yield* buyerReceipt({
        groupId: id,
        nonce: headers['x-cancel-nonce'],
      });
      // What the buyer asked to return, so the receipt says where each
      // request stands (ADR 0090 §2).
      const requests = yield* (yield* ReturnRequestStoreTag).forOrders(
        orders.map(order => String(order.id)),
      );
      return {
        group: receiptGroup(group),
        orders: orders.map(order => envelopeOf(order, [])),
        returnRequests: requests.map(requestEnvelope),
      };
    }),
  ),
  implement(accessRedemption, ({ payload }) =>
    redeemAccess({
      token: stringOf(payload, 'token'),
      capabilityDigest: stringOf(payload, 'capabilityDigest'),
    }),
  ),
  implement(receiptMail, ({ params: { id } }) =>
    sendReceiptMail({ groupId: id }),
  ),
  implement(claimCancellation, ({ params: { id } }) =>
    Effect.gen(function* () {
      const store = yield* ProductOrderStoreTag;
      const claim = yield* store.claimCancellation(id, yield* commandId);
      if (claim._tag === 'claimed') {
        return envelopeOf(claim.order, recordLinks(id));
      }
      if (claim._tag === 'replayed') return yield* answerWithOrder(id);
      const order = yield* store.get(id);
      if (order === undefined) return yield* orderNotFound;
      return yield* new OrderNotCancellable({
        orderId: id,
        reason: `an order in '${order.status}' cannot be cancelled`,
      });
    }),
  ),
  implement(releaseCancellation, ({ params: { id } }) =>
    Effect.gen(function* () {
      const store = yield* ProductOrderStoreTag;
      const released = yield* store.releaseCancellation(id);
      return {
        id,
        outcome: released ? ('released' as const) : ('not-claimed' as const),
      };
    }),
  ),
  implement(confirmed, ({ params: { id } }) => answerMove(id, 'confirm')),
  implement(paymentLinkProviders, () =>
    Effect.map(PaymentLinkProvidersTag, providers => ({ items: providers })),
  ),
  implement(awaitingPayment, ({ params: { id }, payload }) =>
    Effect.gen(function* () {
      const order = yield* awaitPayment({
        orderId: id,
        paymentWindowMs: (payload as { paymentWindowMs?: unknown } | undefined)
          ?.paymentWindowMs,
        commandId: yield* commandId,
      });
      return envelopeOf(order, recordLinks(id));
    }),
  ),
  implement(dispatched, ({ params: { id }, payload }) =>
    answerMove(id, 'mark-dispatched', guideOf(payload)),
  ),
  implement(closed, ({ params: { id }, payload }) =>
    Effect.gen(function* () {
      if (payload.outcome === 'fulfilled') {
        return yield* answerMove(id, 'close-fulfilled');
      }
      // A claimed cancellation settles; a dispatched parcel closes cancelled.
      const store = yield* ProductOrderStoreTag;
      const order = yield* store.get(id);
      if (order === undefined) return yield* orderNotFound;
      if (order.status !== 'cancelling') {
        return yield* answerMove(id, 'close-cancelled');
      }
      const settled = yield* store.settleCancellation(id, yield* commandId);
      return settled === undefined
        ? yield* answerWithOrder(id)
        : envelopeOf(settled, recordLinks(id));
    }),
  ),
  implement(buyerEvidenceAttach, ({ params: { id }, headers, payload }) =>
    attachEvidenceAsBuyer({
      orderId: id,
      nonce: headers['x-cancel-nonce'],
      bytes: payload.bytes,
    }).pipe(
      Effect.map(order => ({
        orderId: id,
        paymentEvidence: evidenceFacts(order.paymentEvidence),
      })),
    ),
  ),
  implement(buyerEvidenceRead, ({ params: { id, evidenceId }, headers }) =>
    evidenceForBuyer({
      orderId: id,
      evidenceId,
      nonce: headers['x-cancel-nonce'],
    }).pipe(Effect.map(servedEvidence)),
  ),
  implement(staffEvidenceRead, ({ params: { id, evidenceId } }) =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      const file = yield* evidenceForStaff({
        orderId: id,
        evidenceId,
        scope: orderScopeFor(principal),
      });
      return servedEvidence(file);
    }),
  ),
  implement(returnClaim, ({ payload }) =>
    Effect.gen(function* () {
      const claimed = yield* claimReturn(
        payload as ReturnClaimPayload,
        yield* commandId,
      );
      return returnEnvelopeOf(claimed);
    }),
  ),
  implement(returnRelease, ({ params: { id } }) =>
    Effect.map(releaseReturn(id), released => ({
      id,
      outcome: released ? ('released' as const) : ('not-claimed' as const),
    })),
  ),
  implement(returnSettlement, ({ params: { id } }) =>
    Effect.gen(function* () {
      const settled = yield* settleReturn(id, yield* commandId);
      return returnEnvelopeOf(settled);
    }),
  ),
  implement(buyerReturnRequest, ({ params: { id }, payload }) => {
    const { cancelNonce, ...asked } = payload;
    return requestReturnAsBuyer({
      orderId: id,
      nonce: cancelNonce,
      payload: asked,
      now: new Date(),
    }).pipe(Effect.map(requestEnvelope));
  }),
  implement(buyerReturnWithdrawal, ({ params: { id }, payload }) =>
    withdrawReturnRequestAsBuyer({
      requestId: id,
      nonce: stringOf(payload, 'cancelNonce'),
      now: new Date(),
    }).pipe(Effect.map(requestEnvelope)),
  ),
  implement(buyerAdjustmentAcceptance, ({ params: { id }, payload }) =>
    acceptAdjustmentAsBuyer({
      orderId: id,
      adjustmentId: payload.adjustmentId,
      nonce: payload.cancelNonce,
      ...(payload.capabilityDigest === undefined
        ? {}
        : { capabilityDigest: payload.capabilityDigest }),
    }).pipe(Effect.map(acceptedEnvelope)),
  ),
  implement(buyerAdjustmentRejection, ({ params: { id }, payload }) =>
    rejectAdjustmentAsBuyer({
      orderId: id,
      adjustmentId: payload.adjustmentId,
      nonce: payload.cancelNonce,
      now: new Date(),
    }).pipe(Effect.map(order => envelopeOf(order, recordLinks(id)))),
  ),
  implement(adjustmentClaim, ({ params: { id, adjustmentId } }) =>
    claimAdjustment({ orderId: id, adjustmentId, now: new Date() }).pipe(
      Effect.map(order => envelopeOf(order, recordLinks(id))),
    ),
  ),
  implement(adjustmentFailure, ({ params: { id, adjustmentId } }) =>
    Effect.map(
      failAdjustment({ orderId: id, adjustmentId, now: new Date() }),
      failed => ({
        id,
        outcome: failed ? ('failed' as const) : ('not-claimed' as const),
      }),
    ),
  ),
  implement(
    adjustmentApplication,
    ({ params: { id, adjustmentId }, payload }) =>
      applyAdjustment({
        orderId: id,
        application: { adjustmentId, ...payload },
      }).pipe(Effect.map(order => envelopeOf(order, recordLinks(id)))),
  ),
  // A buyer's rating of a fulfilled order (ADR 0094).
  implement(buyerRating, ({ params: { id }, payload }) => {
    const { cancelNonce, ...rated } = payload;
    return rateOrderAsBuyer({
      orderId: id,
      nonce: cancelNonce,
      payload: rated,
      now: new Date(),
    }).pipe(
      Effect.map(ratings => ({
        ratings: ratings.map(({ offeringId, stars }) => ({
          offeringId,
          stars,
        })),
      })),
    );
  }),
] as const;
