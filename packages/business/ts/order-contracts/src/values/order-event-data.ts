/** A stored or serialized vendor order, as a store hands it to an event. */
type OrderRecord = Readonly<Record<string, unknown>>;

const LINE_MEMBERS = [
  'offeringId',
  'name',
  'description',
  'specificationId',
  'specificationVersion',
  'saleUnit',
  'quantity',
  'amount',
  'pricePer',
  // The volume price a line was charged at starts from here (ADR 0082 §8).
  'tierFrom',
  'lineTotal',
  'currency',
  'kind',
  'taxTreatment',
  'taxRate',
  'taxableBase',
  'taxAmount',
  // What the line took from a base's stock or a kit's components (ADR 0082
  // §7, ADR 0086): the confirmed payment's wait ships the order from this
  // event, and the parcel's lines must say what goes back on a return
  // (ADR 0092 §5).
  'stockOfferingId',
  'stockUnit',
  'stockQuantity',
  'kitComponents',
] as const;

const ORDER_MEMBERS = [
  'id',
  'number',
  'buyerId',
  'vendorId',
  'groupId',
  'paymentMethod',
  'channel',
  'status',
  'placedAt',
  'paidAt',
  // A payment link's confirmation: the seller's authorization number and when
  // they confirmed it — the fact `order.payment-confirmed` states (ADR 0081 §4).
  // Who confirmed stays on the order; a person's id is not a bus fact.
  'paymentReference',
  'paymentConfirmedAt',
  // Why an order was cancelled: the buyer, the seller, a lapsed payment window.
  'cancelCause',
  'netAmount',
  'taxAmount',
  'totalAmount',
  'currency',
] as const;

const pick = (
  record: OrderRecord,
  members: readonly string[],
): Record<string, unknown> =>
  Object.fromEntries(
    members
      .filter(member => record[member] !== undefined)
      .map(member => [member, record[member]]),
  );

/**
 * The `data` of an `order.*` event, **built member by member** from the order
 * rather than the serialized entity (ADR 0078 §2): whatever the entity gains
 * reaches no subscriber until it is named here, which is a reviewed line.
 *
 * ⚠️ **The buyer's fiscal identity is never named.** A NIT is personal data,
 * and `order.*` reaches every subscriber and a vendor's open tabs; it rides
 * only the fiscal-document event, once something issues one. The seller's
 * identity is a fact of the sale and travels as `sellerTax`.
 */
export const orderEventDataOf = (
  order: OrderRecord,
): Record<string, unknown> => {
  const items = Array.isArray(order['items'])
    ? (order['items'] as readonly OrderRecord[]).map(line =>
        pick(line, LINE_MEMBERS),
      )
    : [];
  return {
    ...pick(order, ORDER_MEMBERS),
    items,
    sellerTax: {
      taxId: order['sellerTaxId'],
      legalName: order['sellerLegalName'],
      taxRegime: order['sellerTaxRegime'],
      establishmentCode: order['sellerEstablishmentCode'],
    },
  };
};

/** A settled return, as `order.returned` carries it beside its order. */
export interface ReturnEventFacts {
  readonly id: string;
  readonly amount: number;
  readonly taxableBase: number;
  readonly taxAmount: number;
  readonly currency: string;
  readonly lines: readonly {
    readonly offeringId: string;
    readonly quantity: number;
    readonly amount: number;
    readonly taxableBase: number;
    readonly taxAmount: number;
  }[];
}

/**
 * The `data` of `order.returned`: the order as every `order.*` carries it,
 * and the return that settled, member by member (ADR 0089 §4). Who recorded
 * the return and why stay on the return; neither is a bus fact.
 */
export const orderReturnedDataOf = (
  order: OrderRecord,
  settled: ReturnEventFacts,
): Record<string, unknown> => ({
  ...orderEventDataOf(order),
  return: {
    id: settled.id,
    amount: settled.amount,
    taxableBase: settled.taxableBase,
    taxAmount: settled.taxAmount,
    currency: settled.currency,
    lines: settled.lines.map(line => ({
      offeringId: line.offeringId,
      quantity: line.quantity,
      amount: line.amount,
      taxableBase: line.taxableBase,
      taxAmount: line.taxAmount,
    })),
  },
});
