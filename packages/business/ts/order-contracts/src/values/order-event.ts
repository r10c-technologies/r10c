import {
  type AudienceEntry,
  Invalid,
  openStruct,
  registerEvent,
} from '@entifix/core';
import { PricePers, SaleUnits } from '@r10c/business-ts-sales-vocabulary';
import { Effect, Schema } from 'effect';

const invalidPayload = (detail: string) =>
  new Invalid({ errors: [{ pointer: '/data', detail, code: 'malformed' }] });

export const ORDER_PLACED = 'order.placed';

export const ORDER_CANCELLED = 'order.cancelled';

/**
 * A seller confirmed the payment a payment-link order waited on. Published
 * because a subscriber exists: the checkout flow's wait is answered by it
 * (ADR 0068, ADR 0081 §4).
 */
export const ORDER_PAYMENT_CONFIRMED = 'order.payment-confirmed';

/**
 * A seller's adjustment of measured lines was accepted and applied before
 * payment: the order's lines and document were rewritten (ADR 0092 §4).
 * Published because a subscriber exists: the realtime slice pushes it to the
 * vendor and to the buyer's open receipt.
 */
export const ORDER_ADJUSTED = 'order.adjusted';

/**
 * The parcel left with a courier, and the order carries its guide. Published
 * because a subscriber exists: the realtime slice pushes it to the buyer's
 * open receipt, so it moves to "on its way" without a reload (ADR 0081 §11).
 */
export const ORDER_DISPATCHED = 'order.dispatched';

/** The order reached its buyer. Published for the buyer's receipt, as above. */
export const ORDER_FULFILLED = 'order.fulfilled';

/**
 * Goods from a fulfilled order came back, and the return settled: its money
 * went back and its stock is on the shelf (ADR 0089). Published because
 * subscribers exist: settlement reverses the returned share of commission,
 * and the realtime slice moves the vendor's and the buyer's open pages.
 * Carries the order as a whole fact, like every `order.*`, plus the return.
 */
export const ORDER_RETURNED = 'order.returned';

/**
 * A buyer asked to return goods, or the vendor decided, or the buyer withdrew
 * (ADR 0090). Published because a subscriber exists: the realtime slice moves
 * the vendor's worklist and the buyer's open receipt. They carry the request,
 * never the order: a request claims nothing.
 */
export const ORDER_RETURN_REQUESTED = 'order.return-requested';
export const ORDER_RETURN_REQUEST_DECIDED = 'order.return-request-decided';

export const ORDER_EVENTS = [
  ORDER_PLACED,
  ORDER_ADJUSTED,
  ORDER_PAYMENT_CONFIRMED,
  ORDER_DISPATCHED,
  ORDER_FULFILLED,
  ORDER_CANCELLED,
] as const;

/**
 * One line, as an order event carries it: what was sold, at what unit price,
 * how many, and its tax (ADR 0078 §2). Every member is required — a line with
 * no tax is not a smaller line, it is a wrong ledger entry.
 */
const OrderLineSchema = openStruct({
  offeringId: Schema.NonEmptyString,
  /** The description as sold, copied onto the line at placement. */
  name: Schema.String,
  /**
   * The specification version the line sold, by record id and number
   * (ADR 0079 §3). `description` rides beside them when the specification had
   * one, and is left to the open struct.
   */
  specificationId: Schema.NonEmptyString,
  specificationVersion: Schema.Finite,
  /** Minor units, for `pricePer` whole `saleUnit`s (ADR 0082 §5). */
  amount: Schema.Finite,
  pricePer: Schema.Literals(PricePers),
  saleUnit: Schema.Literals(SaleUnits),
  /** An integer in the unit's scale: 3500 is 3.5 m (ADR 0082 §2). */
  quantity: Schema.Int,
  /**
   * What the line costs, computed once at placement by `lineTotal` and copied
   * here (ADR 0082 §6). A reader sums it and never multiplies.
   */
  lineTotal: Schema.Int,
  currency: Schema.NonEmptyString,
  kind: Schema.NonEmptyString,
  taxTreatment: Schema.NonEmptyString,
  taxRate: Schema.Finite,
  /** Minor units, for the whole line. */
  taxableBase: Schema.Finite,
  taxAmount: Schema.Finite,
});

/**
 * The seller's fiscal identity, copied onto the order at placement. The id,
 * name and establishment are strings that may still be empty — a seller who has
 * not stated them yet sells all the same — while the regime always has a value.
 */
const SellerTaxSchema = openStruct({
  taxId: Schema.String,
  legalName: Schema.String,
  taxRegime: Schema.NonEmptyString,
  establishmentCode: Schema.String,
});

/**
 * What an order event's `data` must hold: the vendor order **as a whole fact**
 * (ADR 0078 §2) — its id, the one vendor it belongs to, its checkout group and
 * tender, at least one complete line, the seller's fiscal identity and the
 * document's net, tax and total. A consumer that has seen only this event and
 * its own store can write its record.
 *
 * When the order came through a channel, the channel says its type. Pricing a
 * channel that refuses to say which as though there were none would quietly
 * charge the default rate (ADR 0069).
 *
 * ⚠️ **The buyer's fiscal identity is not here, and never will be.** It rides
 * only the fiscal-document event, which no browser receives (ADR 0078 §2).
 *
 * Registered for every name, so the publisher encodes and every consumer
 * decodes against this one schema (ADR 0068). Decoding stays open: a member a
 * consumer does not read is let through.
 */
const ORDER_EVENT_FIELDS = {
  id: Schema.NonEmptyString,
  vendorId: Schema.NonEmptyString,
  groupId: Schema.NonEmptyString,
  paymentMethod: Schema.NonEmptyString,
  status: Schema.NonEmptyString,
  items: Schema.Array(OrderLineSchema).check(Schema.isMinLength(1)),
  sellerTax: SellerTaxSchema,
  netAmount: Schema.Finite,
  taxAmount: Schema.Finite,
  totalAmount: Schema.Finite,
  currency: Schema.NonEmptyString,
  channel: Schema.optional(Schema.NullOr(openStruct({ type: Schema.String }))),
};

export const OrderEventSchema = openStruct(ORDER_EVENT_FIELDS);

for (const name of ORDER_EVENTS)
  registerEvent(name, OrderEventSchema, { versioned: true });

/** One returned line: which offering, how much of it, and its share. */
const ReturnedLineSchema = openStruct({
  offeringId: Schema.NonEmptyString,
  /** In the order line's scale, as the order line's own quantity is. */
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
  amount: Schema.Int,
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
});

/**
 * What `order.returned` adds to the order: the return that settled — its id,
 * which a consumer keys its fold on, what it gave back, and its lines.
 */
export const OrderReturnSchema = openStruct({
  id: Schema.NonEmptyString,
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
  currency: Schema.NonEmptyString,
  lines: Schema.Array(ReturnedLineSchema).check(Schema.isMinLength(1)),
});

/** `order.returned`: the order as a whole fact, and the return that settled. */
export const OrderReturnedSchema = openStruct({
  ...ORDER_EVENT_FIELDS,
  return: OrderReturnSchema,
});

registerEvent(ORDER_RETURNED, OrderReturnedSchema, { versioned: true });

/** `order.return-requested` / `…-decided`: the request as it now stands. */
export const ReturnRequestEventSchema = openStruct({
  id: Schema.NonEmptyString,
  orderId: Schema.NonEmptyString,
  orderNumber: Schema.String,
  vendorId: Schema.NonEmptyString,
  groupId: Schema.NonEmptyString,
  status: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
  mode: Schema.optional(Schema.String),
  returnId: Schema.optional(Schema.String),
});

for (const name of [ORDER_RETURN_REQUESTED, ORDER_RETURN_REQUEST_DECIDED])
  registerEvent(name, ReturnRequestEventSchema, { versioned: true });

/**
 * Who an order event is for: the buyer's party, when the buyer signed in; the
 * organization of the one vendor the order belongs to; and, when the order's
 * checkout group holds a receipt capability, whoever presents it — the
 * anonymous buyer's open receipt, matched by the digest the group keeps and
 * never by the nonce (ADR 0081 §11, ADR 0072). A digest names no one, and an
 * entry without one admits nobody.
 */
export const orderAudience = (
  order: {
    readonly buyerId?: string | undefined;
    readonly vendorId?: string | undefined;
    readonly groupId?: string | undefined;
  },
  receiptDigest?: string,
): AudienceEntry[] => [
  ...(order.buyerId === undefined
    ? []
    : [{ kind: 'party' as const, id: order.buyerId }]),
  ...(order.vendorId === undefined || order.vendorId === ''
    ? []
    : [{ kind: 'organization' as const, id: order.vendorId }]),
  ...(receiptDigest === undefined ||
  receiptDigest === '' ||
  order.groupId === undefined ||
  order.groupId === ''
    ? []
    : [{ kind: 'flow' as const, id: order.groupId, digest: receiptDigest }]),
];

/**
 * A line as a reader pricing an order sees it: what it cost, never the price
 * and quantity it cost that from — multiplying those again is how a measured
 * line is charged a thousand times over (ADR 0082 §6).
 */
export interface PlacedOrderLine {
  readonly vendorId: string;
  readonly lineTotal: number;
  readonly currency: string;
}

export interface PlacedOrder {
  readonly orderId: string;
  /** The one vendor the order belongs to. */
  readonly vendorId: string;
  /** The checkout group it was placed in. */
  readonly groupId: string;
  /** How the buyer pays this vendor: `card`, `cash` or `cod`. */
  readonly paymentMethod: string;
  readonly lines: readonly PlacedOrderLine[];
  /**
   * The channel **type** the sale came through, absent for a storefront
   * checkout. The type travels on the order as a denormalized copy so a
   * platform-plane reader can price by it without a tenant handle (ADR 0024).
   */
  readonly channelType?: string;
}

/** Reads an order event's `data` through the registered schema. */
export const readPlacedOrder = (
  data: unknown,
): Effect.Effect<PlacedOrder, Invalid> =>
  Effect.map(
    Schema.decodeUnknownEffect(OrderEventSchema)(data, { errors: 'all' }).pipe(
      Effect.mapError(error =>
        invalidPayload(`order payload is malformed: ${error.message}`),
      ),
    ),
    order => ({
      orderId: order.id,
      vendorId: order.vendorId,
      groupId: order.groupId,
      paymentMethod: order.paymentMethod,
      // Each line carries its order's vendor, so a reader pricing per line
      // needs no second lookup.
      lines: order.items.map(({ lineTotal, currency }) => ({
        vendorId: order.vendorId,
        lineTotal,
        currency,
      })),
      ...(order.channel === undefined || order.channel === null
        ? {}
        : { channelType: order.channel.type }),
    }),
  );

/** A settled return, as a reader reversing its share of a sale sees it. */
export interface ReturnedOrder {
  readonly orderId: string;
  readonly vendorId: string;
  readonly returnId: string;
  /** Minor units given back for the return, never more than the order. */
  readonly amount: number;
  readonly totalAmount: number;
  readonly currency: string;
}

/** Reads `order.returned`'s `data` through its registered schema. */
export const readReturnedOrder = (
  data: unknown,
): Effect.Effect<ReturnedOrder, Invalid> =>
  Effect.map(
    Schema.decodeUnknownEffect(OrderReturnedSchema)(data, {
      errors: 'all',
    }).pipe(
      Effect.mapError(error =>
        invalidPayload(`order return payload is malformed: ${error.message}`),
      ),
    ),
    order => ({
      orderId: order.id,
      vendorId: order.vendorId,
      returnId: order.return.id,
      amount: order.return.amount,
      totalAmount: order.totalAmount,
      currency: order.return.currency,
    }),
  );

/** `order.cancelled` carries the same order, so it reads the same way. */
export const readCancelledOrder = readPlacedOrder;

/**
 * An order as a reader of what was bought together sees it: the one vendor,
 * and the distinct offerings its lines name, in line order. A kit line is
 * its own offering (ADR 0087 §3); quantities and prices are not read.
 */
export interface OrderOfferings {
  readonly orderId: string;
  readonly vendorId: string;
  readonly offeringIds: readonly string[];
}

/** Reads an order event's `data` for the offerings it holds. */
export const readOrderOfferings = (
  data: unknown,
): Effect.Effect<OrderOfferings, Invalid> =>
  Effect.map(
    Schema.decodeUnknownEffect(OrderEventSchema)(data, { errors: 'all' }).pipe(
      Effect.mapError(error =>
        invalidPayload(`order payload is malformed: ${error.message}`),
      ),
    ),
    order => ({
      orderId: order.id,
      vendorId: order.vendorId,
      // `Array.from`, not a spread: SWC's loose mode miscompiles one.
      offeringIds: Array.from(
        new Set(order.items.map(item => item.offeringId)),
      ),
    }),
  );
