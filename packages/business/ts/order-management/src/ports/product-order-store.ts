import type { NotFound, StoreFailure, StoreFault } from '@entifix/core';
import { Context, type Effect } from 'effect';

import type { CheckoutGroup } from '../entities/checkout-group';
import type { ProductOrder } from '../entities/product-order';
import type { ProductReturn } from '../entities/product-return';
import type { FiscalDocument, FiscalVoid } from '../values/fiscal-document';
import type {
  AdjustedLine,
  AdjustmentStatus,
} from '../values/order-adjustment';
import type { OrderTransition } from '../values/order-transition';
import type { PaymentEvidence } from '../values/payment-evidence';
import type { PaymentLink } from '../values/payment-link';

/** What the seller confirmed a payment link with, and who and when. */
export interface PaymentConfirmation {
  readonly reference: string;
  readonly confirmedBy: string;
  readonly confirmedAt: Date;
}

/** A seller's adjustment, priced on the placed terms (ADR 0092 §2). */
export interface AdjustmentProposal {
  readonly id: string;
  readonly lines: readonly AdjustedLine[];
  readonly totalAmount: number;
  readonly proposedBy: string;
  readonly proposedAt: Date;
}

/** One line as an applied adjustment rewrites it, taxed by the coordinator. */
export interface AppliedLine {
  readonly itemIndex: number;
  readonly quantity: number;
  readonly lineTotal: number;
  readonly taxableBase: number;
  readonly taxAmount: number;
  readonly taxRate: number;
}

/**
 * What an accepted adjustment writes (ADR 0092 §4): the lines it moves and
 * the order's document as the coordinator re-taxed it, against the lines
 * revision it was priced on.
 */
export interface AdjustmentApplication {
  readonly adjustmentId: string;
  readonly linesRevision: number;
  readonly lines: readonly AppliedLine[];
  readonly netAmount: number;
  readonly taxAmount: number;
  readonly totalAmount: number;
}

/** A move of an adjustment's status, from the one it must stand at. */
export interface AdjustmentMove {
  readonly adjustmentId: string;
  readonly from: AdjustmentStatus;
  readonly to: AdjustmentStatus;
  readonly at: Date;
}

/** Why an order waiting on its payment stopped waiting without one. */
/**
 * The guide a parcel left with, as the delivery flow tells the order: its
 * courier, its number and where it is followed — empty when the courier has
 * no page (ADR 0081 §11).
 */
export interface OrderGuide {
  readonly courierName: string;
  readonly trackingNumber: string;
  readonly trackingUrl: string;
}

export type AwaitingPaymentEnd = 'payment-expired' | 'buyer';

/**
 * The orders a fiscal pass has work on (ADR 0078 §6): paid for and not yet
 * certified, and cancelled with a document not yet voided — each only once its
 * last attempt is older than the retry backoff.
 */
export interface FiscalDue {
  readonly certify: readonly string[];
  readonly void: readonly string[];
  /** Settled returns with no credit note yet (ADR 0089 §7): return ids. */
  readonly credit: readonly string[];
}

/** How claiming a return went. */
export type ReturnClaim =
  | { readonly _tag: 'claimed'; readonly productReturn: ProductReturn }
  | { readonly _tag: 'replayed'; readonly productReturn: ProductReturn }
  /** The order is not handed over, or already returned whole. */
  | { readonly _tag: 'notReturnable'; readonly standing: string }
  /** A line moved since the return was priced (`prior` no longer holds). */
  | { readonly _tag: 'stale' }
  | { readonly _tag: 'notFound' };

/** How placing an order went: a new order, or the one a repeated command placed. */
export type OrderPlacement =
  | { readonly _tag: 'placed'; readonly order: ProductOrder }
  | { readonly _tag: 'replayed'; readonly order: ProductOrder };

/** How a cancellation claim went. */
export type CancellationClaim =
  | { readonly _tag: 'claimed'; readonly order: ProductOrder }
  | { readonly _tag: 'replayed' }
  | { readonly _tag: 'notClaimable' };

/** How opening a checkout group went. */
export type GroupOpening =
  | { readonly _tag: 'opened'; readonly group: CheckoutGroup }
  | { readonly _tag: 'replayed'; readonly group: CheckoutGroup };

/**
 * The `order` store's vendor orders. Every move is a conditional write on the
 * statuses it is legal from; placing, and every move that ends an order
 * cancelled, announce themselves in the same unit.
 */
export interface ProductOrderStore {
  readonly get: (
    orderId: string,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /** Every vendor order in one checkout group. */
  readonly forGroup: (
    groupId: string,
  ) => Effect.Effect<readonly ProductOrder[], StoreFault>;
  /**
   * Place a vendor order, adding it to its group in the same unit; refused
   * `NotFound` when the group it names was never opened.
   */
  readonly place: (
    order: ProductOrder,
    commandId: string | undefined,
  ) => Effect.Effect<OrderPlacement, StoreFailure | NotFound>;
  /** A compensation: delete the order and take it out of its group. */
  readonly remove: (orderId: string) => Effect.Effect<boolean, StoreFault>;
  /**
   * Make one move, conditional on the statuses it is legal from; `undefined`
   * when the order stood anywhere else. A repeated command answers the order as
   * it stands.
   */
  readonly move: (
    orderId: string,
    transition: Exclude<
      OrderTransition,
      | 'claim-cancel'
      | 'settle-cancel'
      | 'await-payment'
      | 'confirm-payment'
      | 'end-awaiting-payment'
    >,
    commandId: string | undefined,
    /** Written beside `mark-dispatched` when the parcel left with a courier. */
    guide?: OrderGuide,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /** Claim a `paid` or `confirmed` order for cancellation, remembering which. */
  readonly claimCancellation: (
    orderId: string,
    commandId: string | undefined,
  ) => Effect.Effect<CancellationClaim, StoreFault>;
  /** The claim's compensation: back to the status it was claimed from. */
  readonly releaseCancellation: (
    orderId: string,
  ) => Effect.Effect<boolean, StoreFault>;
  /** Close a claimed order as cancelled, and announce it. */
  readonly settleCancellation: (
    orderId: string,
    commandId: string | undefined,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * A payment-link order's commit point: `pending → awaiting-payment`,
   * stamping when it stops waiting. A repeated command answers the order as
   * it stands; `undefined` when it stood anywhere else.
   */
  readonly awaitPayment: (
    orderId: string,
    paymentDueAt: Date,
    commandId: string | undefined,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * The seller's confirmation: `awaiting-payment → paid`, recording the
   * authorization number, and announcing `order.payment-confirmed` in the
   * same unit. `undefined` when the order was not waiting — an expiry or a
   * withdrawal won (ADR 0081 §4) — or an adjustment stood proposed or
   * running, which the buyer answers first (ADR 0092 §3).
   */
  readonly confirmPayment: (
    orderId: string,
    confirmation: PaymentConfirmation,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * An order that stops waiting without its payment: `awaiting-payment →
   * cancelled`, recording why, and announcing `order.cancelled` in the same
   * unit. An expiry matches only an order whose `paymentDueAt` is before
   * `now`. `undefined` when it was not waiting (or not yet due).
   */
  readonly endAwaitingPayment: (
    orderId: string,
    cause: AwaitingPaymentEnd,
    now: Date,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /** The ids of every order still waiting whose window ended before `now`. */
  readonly overduePayments: (
    now: Date,
  ) => Effect.Effect<readonly string[], StoreFault>;
  /**
   * Propose an adjustment on an order still waiting for its payment, one
   * conditional write announced as `order.adjustment-proposed`: it replaces
   * a proposal nobody answered, or one rejected or failed, and never one
   * running or applied (ADR 0092 §2–§3). `undefined` when it could not.
   */
  readonly proposeAdjustment: (
    orderId: string,
    proposal: AdjustmentProposal,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Move the named adjustment's status, conditional on the one it leaves —
   * a buyer's rejection, the flow's claim and its compensation. A move
   * already made answers the order as it stands; `undefined` when the order
   * holds another adjustment, or this one stands anywhere else.
   */
  readonly moveAdjustment: (
    orderId: string,
    move: AdjustmentMove,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Rewrite the order's lines and document as an accepted adjustment says,
   * conditional on the order still waiting, on that adjustment running and
   * on the lines revision it was priced on; bump the revision, mark it
   * `applied`, restate the group's totals and announce `order.adjusted` — one
   * unit. An application already made answers the order as it stands;
   * `undefined` when it could not apply.
   */
  readonly applyAdjustment: (
    orderId: string,
    application: AdjustmentApplication,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Set the link the buyer pays by, on an order still waiting; the last one
   * set wins. `undefined` when the order was not waiting.
   */
  readonly setPaymentLink: (
    orderId: string,
    link: PaymentLink & { readonly setBy: string; readonly setAt: Date },
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Claim a return (ADR 0089 §2): hold each line's quantity on the order —
   * one conditional write, matching only while the order is returnable and
   * every line still holds the `prior` its share was priced against — and
   * write the return `pending`, in one unit. Keyed on the return's id, so a
   * redelivery answers the first claim.
   */
  readonly claimReturn: (
    productReturn: ProductReturn,
    commandId: string | undefined,
  ) => Effect.Effect<ReturnClaim, StoreFault>;
  /**
   * The claim's compensation: give the held quantities back and mark the
   * return `released`. `false` when it was never claimed or is no longer
   * pending — a compensation is delivered at least once.
   */
  readonly releaseReturn: (
    returnId: string,
  ) => Effect.Effect<boolean, StoreFault>;
  /**
   * Settle a claimed return once its money went back: move each held
   * quantity to the line's returned one, add the amount to the order's
   * `returnedAmount`, set its status, mark the return `settled`, and announce
   * `order.returned` — all in one unit. A settled return answers as it
   * stands; `undefined` when it was never claimed or was released.
   */
  readonly settleReturn: (
    returnId: string,
    commandId: string | undefined,
  ) => Effect.Effect<ProductReturn | undefined, StoreFault>;
  readonly getReturn: (
    returnId: string,
  ) => Effect.Effect<ProductReturn | undefined, StoreFault>;
  /** The orders a fiscal pass has work on, at most one batch of each. */
  readonly fiscalDue: (
    retryBefore: Date,
  ) => Effect.Effect<FiscalDue, StoreFault>;
  /**
   * Take an order for one fiscal attempt: stamp `fiscalAttemptAt` with `now`,
   * conditional on the last attempt being absent or before `retryBefore`. The
   * order as it now stands, or `undefined` when another pass holds it — so of
   * two replicas exactly one asks the certifier.
   */
  readonly claimFiscalAttempt: (
    orderId: string,
    now: Date,
    retryBefore: Date,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Record the certified document, only on an order that holds none; clears
   * the attempt and any failure. `false` when it already held one.
   */
  readonly recordFiscalDocument: (
    orderId: string,
    document: FiscalDocument,
  ) => Effect.Effect<boolean, StoreFault>;
  /**
   * Record the annulment, only on a cancelled order holding a document not yet
   * voided; clears the attempt and any failure. `false` otherwise.
   */
  readonly recordFiscalVoid: (
    orderId: string,
    annulment: FiscalVoid,
  ) => Effect.Effect<boolean, StoreFault>;
  /**
   * Take a settled return for one credit-note attempt, as
   * {@link claimFiscalAttempt} takes an order. `undefined` when another pass
   * holds it, or it holds a note already.
   */
  readonly claimReturnFiscalAttempt: (
    returnId: string,
    now: Date,
    retryBefore: Date,
  ) => Effect.Effect<ProductReturn | undefined, StoreFault>;
  /**
   * Record the credit note, only on a settled return holding none; clears the
   * attempt and any failure. `false` when it already held one.
   */
  readonly recordCreditNote: (
    returnId: string,
    document: FiscalDocument,
  ) => Effect.Effect<boolean, StoreFault>;
  /** Record why a credit-note attempt failed. It never moves the return. */
  readonly recordReturnFiscalFailure: (
    returnId: string,
    reason: string,
  ) => Effect.Effect<boolean, StoreFault>;
  /** Record why an attempt failed. It never moves the order. */
  readonly recordFiscalFailure: (
    orderId: string,
    reason: string,
  ) => Effect.Effect<boolean, StoreFault>;
  /**
   * Append one payment receipt's record (ADR 0081 §6): one conditional write,
   * only while the order is `awaiting-payment` and holds fewer than
   * `maxCount` receipts. The order as it now stands, or `undefined` when either
   * condition failed — so an attach racing a cancellation or an expiry has
   * exactly one winner, and the loser deletes the bytes it wrote.
   */
  readonly appendEvidence: (
    orderId: string,
    evidence: PaymentEvidence,
    maxCount: number,
  ) => Effect.Effect<ProductOrder | undefined, StoreFault>;
  /**
   * Forget where the receipts of a group's orders live (ADR 0081 §9): stamp
   * `redactedAt` on each one that still has a key and remove the key. Answers
   * the keys it removed, for the caller to delete; a second pass answers none.
   */
  readonly redactEvidence: (
    groupId: string,
    now: Date,
  ) => Effect.Effect<readonly string[], StoreFault>;
  /** Which of `keys` some order's receipt still points at. */
  readonly referencedEvidence: (
    keys: readonly string[],
  ) => Effect.Effect<ReadonlySet<string>, StoreFault>;
  /** Fold one order's share of a capture: `pending → paid`, once per claim. */
  readonly markPaid: (
    claim: { readonly consumer: string; readonly eventId: string },
    orderId: string,
    paidAt: string,
  ) => Effect.Effect<'claimed' | 'duplicate', StoreFault>;
}

export class ProductOrderStoreTag extends Context.Service<
  ProductOrderStoreTag,
  ProductOrderStore
>()('ProductOrderStoreTag') {}

/**
 * The `order` store's checkout groups — the buyer's receipt across sellers.
 * Opened before its orders, and deleted only as the checkout's compensation.
 */
/** One mailed access link, as stored: its digest and its two stamps. */
export interface AccessGrant {
  readonly digest: string;
  readonly expiresAt: Date;
  /**
   * When the link was mailed. Absent for a link handed to a signed-in buyer
   * rather than mailed, which leaves the last mailing's stamp — and with it
   * find-my-order's interval — as it was.
   */
  readonly sentAt?: Date;
}

export interface CheckoutGroupStore {
  readonly get: (
    groupId: string,
  ) => Effect.Effect<CheckoutGroup | undefined, StoreFault>;
  readonly open: (
    group: CheckoutGroup,
    commandId: string | undefined,
  ) => Effect.Effect<GroupOpening, StoreFailure>;
  readonly remove: (groupId: string) => Effect.Effect<boolean, StoreFault>;
  /**
   * Store a fresh access link on a group, replacing any earlier one; with
   * `notSentSince`, only when no link went out after it — one conditional
   * write, so two racing lookups mail once. `undefined` when the group does
   * not exist or the interval had not passed.
   */
  readonly issueAccess: (
    groupId: string,
    grant: AccessGrant,
    notSentSince?: Date,
  ) => Effect.Effect<CheckoutGroup | undefined, StoreFault>;
  /**
   * Redeem an access link: one conditional write that matches the digest and
   * an unexpired link, replaces the cancel digest with `cancelDigest` and
   * clears the link. The group's id, or `undefined` when nothing matched —
   * so of two racing redemptions exactly one wins.
   */
  readonly redeemAccess: (
    accessDigest: string,
    cancelDigest: string,
    now: Date,
  ) => Effect.Effect<string | undefined, StoreFault>;
  /** The group a number names: its own, or one of its vendor orders'. */
  readonly findByNumber: (
    number: string,
  ) => Effect.Effect<CheckoutGroup | undefined, StoreFault>;
  /**
   * The retention sweep's write (ADR 0076 §4): remove the buyer's `contact`
   * from every group whose receipt window ended before `now` and whose every
   * order is `fulfilled` or `cancelled`, stamping `redactedAt`. The copy the
   * group's opening command remembered for a redelivery goes with it, or the
   * data would leave the record and stay in the store. Answers the ids of the
   * groups it redacted, so their orders' receipts can go with them (ADR 0081
   * §9); a group already redacted is not answered again.
   */
  readonly redactEndedReceipts: (
    now: Date,
  ) => Effect.Effect<readonly string[], StoreFault>;
}

export class CheckoutGroupStoreTag extends Context.Service<
  CheckoutGroupStoreTag,
  CheckoutGroupStore
>()('CheckoutGroupStoreTag') {}
