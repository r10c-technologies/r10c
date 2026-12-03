import type { Recipe } from '@entifix/business/compose';
import {
  defineCatalog,
  flowCommit,
  type SlipAudienceEntry,
  type SlipSegment,
} from '@entifix/business/flow';
import { openStruct } from '@entifix/core';
import {
  BuyerContactSchema,
  holdReferenceOf,
} from '@r10c/business-ts-order-contracts';
import { ORDER_FRAGMENTS } from '@r10c/business-ts-order-management';
import { PAYMENT_FRAGMENTS } from '@r10c/business-ts-payment-management';
import { SALES_FRAGMENTS } from '@r10c/business-ts-sales-management';
import {
  confirmedBySeller,
  onAccount,
  OrderTenders,
  PricePers,
  SalesChannelTypes,
  type SaleUnit,
  SaleUnits,
  SoldCharacteristic,
  VariantValue,
} from '@r10c/business-ts-sales-vocabulary';
import {
  FULFILMENT_FRAGMENTS,
  pickupIdOf,
} from '@r10c/business-ts-shipping-order-management';
import { STOCK_FRAGMENTS } from '@r10c/business-ts-stock-management';
import { Schema } from 'effect';

/**
 * Every fragment r10c composes flows from, assembled in the one place allowed
 * to name every domain (ADR 0065). A domain declares its own fragments; this
 * shell only collects them, and a recipe references them by `id@n` string.
 */
export const flowCatalog = defineCatalog([
  ...STOCK_FRAGMENTS,
  ...ORDER_FRAGMENTS,
  ...PAYMENT_FRAGMENTS,
  ...FULFILMENT_FRAGMENTS,
  ...SALES_FRAGMENTS,
  flowCommit,
]);

/**
 * The tenders a checkout can be composed for — the one set the order, payment
 * and shipping records carry, `cod` and `link` included (ADR 0070, ADR 0081).
 */
export const PAYMENT_METHODS = OrderTenders;

/** A positive whole number of milliseconds. */
const Millis = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * What a payment-link checkout's waits are correlated with: the order's group
 * and its vendor. Both are known when the flow is composed — the group is the
 * flow's own id — while the order's id is minted by a step, so the
 * coordinator's `order.*` consumer signals by them (ADR 0081 §4).
 */
export const paymentCorrelation = (groupId: string, vendorId: string) =>
  `payment:${groupId}:${vendorId}`;

/** What a payment-link order's wait is answered with. */
export const PAYMENT_OUTCOMES = {
  confirmed: 'confirmed',
  cancelled: 'cancelled',
} as const;

const AWAIT_PAYMENT = 'order.payment-decision';

/** The entitlement a vendor holds to ship what it sells. */
const SHIPPING = 'shipping-order-management';

/**
 * What a presentation's line takes from its base's stock (ADR 0082 §7): the
 * base, its unit and how much — stated by the coordinator from the published
 * factor, and copied by the order and the shipment, so a cancellation or a
 * return puts back what was taken. Absent on a line that draws on no base.
 */
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * What a kit's line takes from one component's stock
 * ([ADR 0086](../../../../../docs/adr/0086-a-kit-sells-several-offerings-at-one-price.md)):
 * the component, how many one kit holds, and the stock the **whole line**
 * took — stated by the coordinator from what one kit takes, and copied by the
 * order and the shipment, so a cancellation or a return puts each back.
 */
const KitTaken = openStruct({
  offeringId: Schema.NonEmptyString,
  quantity: PositiveInt,
  stockOfferingId: Schema.NonEmptyString,
  stockUnit: Schema.Literals(SaleUnits),
  stockQuantity: PositiveInt,
});

const StockTaken = {
  stockOfferingId: Schema.optionalKey(Schema.NonEmptyString),
  stockUnit: Schema.optionalKey(Schema.Literals(SaleUnits)),
  stockQuantity: Schema.optionalKey(PositiveInt),
  // A kit's components, each held on its own stock (ADR 0086). A kit draws on
  // no base, so a line carries one or the other, never both.
  kitComponents: Schema.optionalKey(
    Schema.Array(KitTaken).check(Schema.isMinLength(1)),
  ),
};

/**
 * Whether no two of `lines` would compose to one step: a line is keyed by its
 * offering, so the same offering twice in one vendor's part would give two
 * holds one name and one idempotency key, and the second would answer the
 * first's hold. A caller merges them; one that did not is refused.
 */
const distinctOfferings = (lines: readonly { readonly offeringId: string }[]) =>
  new Set(lines.map(line => line.offeringId)).size === lines.length;

/**
 * One priced line: the offering, what it is sold as, how many in which unit,
 * and its price and what that price buys. The name, the description, the
 * price, its terms and the specification version are all copied from the
 * projection the caller priced from, so the order and the shipment keep what
 * was sold (#582, ADR 0079 §3). `lineTotal` is the coordinator's: computed
 * once by `lineTotal` over those terms, whatever the caller sent (ADR 0082 §6).
 */
const Line = openStruct({
  offeringId: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  description: Schema.optionalKey(Schema.String),
  specificationId: Schema.NonEmptyString,
  specificationVersion: Schema.Number,
  saleUnit: Schema.Literals(SaleUnits),
  /** In the unit's scale: 3500 is 3.5 m (ADR 0082 §2). */
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
  amount: Schema.Int,
  pricePer: Schema.Literals(PricePers),
  // The `from` of the volume price `amount` was taken at, when one was: the
  // caller chose it by `tieredPrice` over the published tiers (ADR 0082 §8).
  tierFrom: Schema.optionalKey(Schema.Int),
  // What it was sold as, copied from the publication the caller priced from,
  // so the order line keeps it (ADR 0079 open question 2, ADR 0085).
  characteristics: Schema.optionalKey(Schema.Array(SoldCharacteristic)),
  variantValues: Schema.optionalKey(Schema.Array(VariantValue)),
  ...StockTaken,
  // Stated by the coordinator, never the caller (ADR 0078 §6, ADR 0082 §6).
  lineTotal: Schema.Int,
  currency: Schema.NonEmptyString,
  kind: Schema.optionalKey(Schema.String),
  taxTreatment: Schema.optionalKey(Schema.String),
  taxRate: Schema.optionalKey(Schema.Number),
  taxableBase: Schema.optionalKey(Schema.Number),
  taxAmount: Schema.optionalKey(Schema.Number),
});
type Line = typeof Line.Type;

/**
 * One vendor's part of a basket: whose lines, how the buyer pays them, and the
 * entitlements the coordinator **verified for that vendor** — never the
 * caller's, and never what the caller sent: the coordinator overwrites them
 * before composing, so a storefront buyer, who holds none, starts a checkout
 * whose vendors do.
 */
const VendorPart = openStruct({
  vendorId: Schema.NonEmptyString,
  paymentMethod: Schema.Literals(PAYMENT_METHODS),
  lines: Schema.Array(Line).check(
    Schema.isMinLength(1),
    Schema.makeFilter(distinctOfferings, {
      message: 'a vendor’s part names each offering on one line',
    }),
  ),
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The seller's fiscal identity and the document's sums, **stated by the
   * coordinator** from the published vendor and the tax rules — overwritten,
   * like the entitlements, whatever the caller sent (ADR 0078 §6).
   */
  sellerTax: Schema.optionalKey(
    openStruct({
      taxId: Schema.String,
      legalName: Schema.String,
      taxRegime: Schema.String,
      establishmentCode: Schema.String,
    }),
  ),
  netAmount: Schema.optionalKey(Schema.Number),
  taxAmount: Schema.optionalKey(Schema.Number),
  totalAmount: Schema.optionalKey(Schema.Number),
  /**
   * The vendor's own customer this part is sold to on account (ADR 0088 §2),
   * as the vendor's store answered for it — sales-service at a counter, the
   * coordinator's read of a linked buyer's terms on the storefront (ADR 0093
   * §4). Never the caller's word: the charge checks it again where it writes.
   */
  customer: Schema.optionalKey(
    openStruct({ id: Schema.NonEmptyString, name: Schema.String }),
  ),
});
type VendorPart = typeof VendorPart.Type;

/** Where a sale was made: the storefront, or one of a vendor's own channels. */
const Channel = openStruct({
  type: Schema.Literals(SalesChannelTypes),
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
});

/**
 * What a checkout starts from. `groupId` is the flow's own id, stated by the
 * coordinator (ADR 0069); the digests are the storefront's — one lets a buyer
 * cancel from their receipt, the other lets an anonymous buyer hear the flow.
 */
export const CheckoutStart = openStruct({
  groupId: Schema.NonEmptyString,
  channel: Channel,
  vendors: Schema.Array(VendorPart).check(Schema.isMinLength(1)),
  totals: Schema.Array(
    openStruct({ currency: Schema.NonEmptyString, amount: Schema.Number }),
  ),
  buyerId: Schema.optionalKey(Schema.String),
  cancelDigest: Schema.optionalKey(Schema.String),
  capabilityDigest: Schema.optionalKey(Schema.String),
  /**
   * The buyer's contact and destination (ADR 0076 §3): required from the
   * storefront, whose parcels go somewhere, and absent at a counter, whose
   * walk-in leaves with the goods. Its meaning is checked where it is stored.
   */
  contact: Schema.optionalKey(BuyerContactSchema),
  /** The locale the buyer checked out in. */
  locale: Schema.optionalKey(Schema.String),
  /**
   * How long a payment-link segment waits for its seller's confirmation, and
   * the grace either side, stated by the coordinator from its configuration —
   * never the caller's (ADR 0081 §3). Required when any segment pays by link.
   */
  paymentWindowMs: Schema.optionalKey(Millis),
  paymentGraceMs: Schema.optionalKey(Millis),
  /**
   * The buyer's fiscal identity, normalized by the coordinator — consumidor
   * final when none was given. Stored on each order, never announced on
   * `order.*` (ADR 0078 §2).
   */
  buyerTax: Schema.optionalKey(
    openStruct({
      idType: Schema.String,
      taxId: Schema.String,
      name: Schema.String,
    }),
  ),
}).check(
  Schema.makeFilter(
    start => start.channel.type !== 'storefront' || start.contact !== undefined,
    { message: 'a storefront checkout names the buyer’s contact' },
  ),
  Schema.makeFilter(
    start =>
      !start.vendors.some(part => confirmedBySeller(part.paymentMethod)) ||
      (start.paymentWindowMs !== undefined &&
        start.paymentGraceMs !== undefined),
    { message: 'a checkout paying by link states its payment window' },
  ),
  // A sale on account names who owes it, on the part it is charged for.
  Schema.makeFilter(
    start =>
      start.vendors.every(
        part => !onAccount(part.paymentMethod) || part.customer !== undefined,
      ),
    { message: 'a sale on account names the customer who owes it' },
  ),
  // On the storefront a vendor's customer is the verified buyer's own, and
  // only on the part they buy on account (ADR 0093 §4): any other part would
  // carry a tenant id nothing checked.
  Schema.makeFilter(
    start =>
      start.channel.type !== 'storefront' ||
      start.vendors.every(
        part =>
          part.customer === undefined ||
          (onAccount(part.paymentMethod) && start.buyerId !== undefined),
      ),
    {
      message:
        'a storefront checkout names a customer only for a signed-in buyer on account',
    },
  ),
);
export type CheckoutStart = typeof CheckoutStart.Type;

/** A vendor's lines total: what each line cost, as the coordinator stated it. */
const totalOf = (lines: readonly Line[]) =>
  lines.reduce((sum, line) => sum + line.lineTotal, 0);

/** The vendor part a segment was expanded for. */
const partOf = (
  vendors: readonly VendorPart[],
  segment: SlipSegment | undefined,
): VendorPart =>
  vendors.find(part => part.vendorId === segment?.vendor) as VendorPart;

/**
 * Money taken at checkout — card online, card or cash at a counter. Cash on
 * delivery is collected later by a courier, and a payment link is paid
 * outside the platform and confirmed by its seller.
 */
const paysNow = (part: VendorPart) =>
  part.paymentMethod !== 'cod' &&
  !confirmedBySeller(part.paymentMethod) &&
  !onAccount(part.paymentMethod);

/** A segment carried on the customer's account (ADR 0088 §4). */
const charged = (segment: SlipSegment | undefined) =>
  segment?.paymentMethod !== undefined && onAccount(segment.paymentMethod);

/** A segment paid by a link its seller confirms (ADR 0081). */
const byLink = (segment: SlipSegment | undefined) =>
  segment?.paymentMethod !== undefined &&
  confirmedBySeller(segment.paymentMethod);

/** Both windows of a link checkout; the start refuses one missing them. */
const windowsOf = (start: CheckoutStart) => ({
  window: start.paymentWindowMs as number,
  grace: start.paymentGraceMs as number,
});

const SECOND = 1000;

const atCounter = (start: CheckoutStart) => start.channel.type !== 'storefront';

const holds = (segment: SlipSegment | undefined, entitlement: string) =>
  segment?.entitlements?.includes(entitlement) === true;

/** What one line of a kit took from one component's stock. */
type KitTaken = typeof KitTaken.Type;

/**
 * One line per offering, keyed by it, for a `perLine` step in its segment.
 * A presentation's line moves its base's stock — the base, in the base's unit,
 * by what the line took (ADR 0082 §7) — and keeps its own key, so a box and
 * loose units of one base are two lines competing for one balance.
 *
 * A kit's line is one step **per component**, keyed `<kit>~<component>`
 * (ADR 0086): each holds, converts, releases and restores on its own, so the
 * stock fragments never learn the word, and a component also sold loose in
 * the same basket keeps its own key.
 */
const linesOf = (
  lines: readonly {
    readonly offeringId: string;
    readonly unit: SaleUnit;
    readonly quantity: number;
    readonly stockOfferingId?: string;
    readonly stockUnit?: SaleUnit;
    readonly stockQuantity?: number;
    readonly kitComponents?: readonly KitTaken[];
  }[],
) =>
  lines.flatMap(line =>
    line.kitComponents === undefined
      ? [ownLineOf(line)]
      : line.kitComponents.map(component => ({
          key: `${line.offeringId}~${component.offeringId}`,
          parameters: {
            offeringId: component.stockOfferingId,
            unit: component.stockUnit,
            quantity: component.stockQuantity,
          },
        })),
  );

const ownLineOf = (line: Parameters<typeof linesOf>[0][number]) => ({
  key: line.offeringId,
  parameters:
    line.stockOfferingId !== undefined &&
    line.stockUnit !== undefined &&
    line.stockQuantity !== undefined
      ? {
          offeringId: line.stockOfferingId,
          unit: line.stockUnit,
          quantity: line.stockQuantity,
        }
      : {
          offeringId: line.offeringId,
          unit: line.unit,
          quantity: line.quantity,
        },
});

/** The stock a line took, absent members left absent. */
const takenOf = (line: {
  readonly stockOfferingId?: string;
  readonly stockUnit?: SaleUnit;
  readonly stockQuantity?: number;
  readonly kitComponents?: readonly KitTaken[];
}) => ({
  ...(line.kitComponents === undefined
    ? {}
    : { kitComponents: line.kitComponents }),
  ...(line.stockOfferingId === undefined
    ? {}
    : { stockOfferingId: line.stockOfferingId }),
  ...(line.stockUnit === undefined ? {} : { stockUnit: line.stockUnit }),
  ...(line.stockQuantity === undefined
    ? {}
    : { stockQuantity: line.stockQuantity }),
});

/** Every flow reaches the flow itself, by capability, and the vendors it acts for. */
const audienceOf = (
  flowId: string,
  vendors: readonly string[],
  capabilityDigest: string | undefined,
  buyerId: string | undefined,
): SlipAudienceEntry[] => [
  ...(capabilityDigest === undefined
    ? []
    : [{ kind: 'flow' as const, id: flowId, digest: capabilityDigest }]),
  ...vendors.map(id => ({ kind: 'organization' as const, id })),
  ...(buyerId === undefined ? [] : [{ kind: 'party' as const, id: buyerId }]),
];

/**
 * The shipment a storefront segment opens: the courier's copy of the buyer's
 * contact, the lines under the names they were sold as, and what a courier
 * collects — at the checkout's commit point for a card or cash-on-delivery
 * order, and once its seller confirmed for a link order.
 */
const openShipment = (
  _context: unknown,
  start: CheckoutStart,
  segment: SlipSegment | undefined,
) => {
  const part = partOf(start.vendors, segment);
  // Only a storefront sale ships, and `CheckoutStart` refuses one
  // that names no contact.
  const contact = start.contact as NonNullable<CheckoutStart['contact']>;
  return {
    // The courier's copy: who receives it and where, never the
    // email (ADR 0076 §1). The order's number is the write's.
    destination: {
      name: contact.name,
      phone: contact.phone,
      destination: contact.destination,
    },
    organizationId: part.vendorId,
    paymentMethod: part.paymentMethod,
    amountDue: part.paymentMethod === 'cod' ? totalOf(part.lines) : 0,
    taxableBase: part.netAmount,
    taxAmount: part.taxAmount,
    taxRegime: part.sellerTax?.taxRegime,
    currency: part.lines[0]?.currency,
    lines: part.lines.map(line => ({
      offeringId: line.offeringId,
      name: line.name,
      unit: line.saleUnit,
      quantity: line.quantity,
      // A return restores what the line took from its base (ADR 0082 §7).
      ...takenOf(line),
    })),
  };
};

/**
 * A confirmed link order's shipment: who and where from the start, but what
 * goes in the parcel and its tax from the wait — the order as confirmed — so
 * they are left out here (ADR 0092 §5). A link order is owed nothing on
 * delivery.
 */
const openConfirmedShipment = (
  context: unknown,
  start: CheckoutStart,
  segment: SlipSegment | undefined,
) => {
  const {
    lines: _lines,
    taxableBase: _base,
    taxAmount: _tax,
    ...rest
  } = openShipment(context, start, segment);
  return rest;
};

/**
 * What a payment-link order's wait is answered with when its seller
 * confirmed it, read off the `order.payment-confirmed` event — the order as
 * it now stands: its total, net and tax, and the lines its shipment carries.
 * The coordinator's `order.*` consumer signals it; the steps after the wait
 * bind it, and never the checkout's start (ADR 0092 §5).
 */
export const confirmedAnswerOf = (order: {
  readonly totalAmount: number;
  readonly netAmount: number;
  readonly taxAmount: number;
  readonly items: readonly {
    readonly offeringId: string;
    readonly name: string;
    readonly saleUnit: SaleUnit;
    readonly quantity: number;
    readonly stockOfferingId?: string;
    readonly stockUnit?: SaleUnit;
    readonly stockQuantity?: number;
    readonly kitComponents?: readonly KitTaken[];
  }[];
}) => ({
  amount: order.totalAmount,
  taxableBase: order.netAmount,
  taxAmount: order.taxAmount,
  lines: order.items.map(item => ({
    offeringId: item.offeringId,
    name: item.name,
    unit: item.saleUnit,
    quantity: item.quantity,
    ...takenOf(item),
  })),
});

/**
 * Checkout (ADR 0069, ADR 0070, ADR 0081). Open the buyer's group under the
 * flow's id; per vendor, check a cash-on-delivery seller may take it, hold each
 * line and write that vendor's order; take the money for every vendor paying
 * now in one capture — the pivot — or, for a basket all on delivery or by
 * link, pass `flow.commit`; then per vendor convert its holds and confirm its
 * order, and open its shipment (from the storefront) or hand the goods over
 * (at a counter).
 *
 * A vendor paid by link is committed and then waits: its order waits for the
 * seller's confirmation, and on it the segment does then what a card segment
 * did at the commit point — or, the window lapsed or the buyer withdrew, lets
 * its holds go.
 *
 * Every segment is one vendor, carrying its own tender and the entitlements
 * verified for it, so a mixed basket captures only the card vendors' shares.
 */
export const checkoutRecipe: Recipe<CheckoutStart> = {
  name: 'checkout',
  input: CheckoutStart,
  requiresCommitPoint: true,
  segments: start =>
    start.vendors.map(part => ({
      vendor: part.vendorId,
      paymentMethod: part.paymentMethod,
      entitlements: part.entitlements ?? [],
    })),
  lines: (start, segment) =>
    linesOf(
      partOf(start.vendors, segment).lines.map(line => ({
        offeringId: line.offeringId,
        unit: line.saleUnit,
        quantity: line.quantity,
        ...takenOf(line),
      })),
    ),
  audience: (start, _context, flowId) =>
    audienceOf(
      flowId,
      start.vendors.map(part => part.vendorId),
      start.capabilityDigest,
      start.buyerId,
    ),
  stages: [
    {
      name: 'group',
      steps: [
        {
          ref: 'order.open-group@3',
          parameters: (_context, start) => ({
            id: start.groupId,
            totals: start.totals,
            ...(start.contact === undefined ? {} : { contact: start.contact }),
            ...(start.locale === undefined ? {} : { locale: start.locale }),
            ...(start.buyerId === undefined ? {} : { buyerId: start.buyerId }),
            ...(start.cancelDigest === undefined
              ? {}
              : { cancelDigest: start.cancelDigest }),
          }),
        },
      ],
    },
    {
      name: 'place',
      perSegment: true,
      steps: [
        {
          ref: 'payment.cod-eligible@1',
          when: (_context, _start, segment) => segment?.paymentMethod === 'cod',
          parameters: (_context, start, segment) => ({
            vendorId: segment?.vendor,
            amount: totalOf(partOf(start.vendors, segment).lines),
          }),
        },
        {
          ref: 'stock.reserve@5',
          parameters: (_context, start, segment, line) => {
            // Named by the group and the line, so a seller's adjustment finds
            // the hold again from the order (ADR 0092 §4).
            const named = {
              organizationId: segment?.vendor,
              reference: holdReferenceOf(start.groupId, String(line?.key)),
            };
            if (!byLink(segment)) return named;
            // A link order's hold outlives the seller's decision: the order
            // expires at the window, the wait strands at window + grace, and
            // the hold lasts window + 2 × grace (ADR 0081 §3).
            const { window, grace } = windowsOf(start);
            return {
              ...named,
              holdSeconds: Math.ceil((window + 2 * grace) / SECOND),
            };
          },
        },
        {
          ref: 'order.write@7',
          parameters: (_context, start, segment) => {
            const part = partOf(start.vendors, segment);
            return {
              vendorId: part.vendorId,
              paymentMethod: part.paymentMethod,
              items: part.lines,
              // An order is documented at placement or never; a part the
              // coordinator could not state is refused by the write.
              sellerTaxId: part.sellerTax?.taxId,
              sellerLegalName: part.sellerTax?.legalName,
              sellerTaxRegime: part.sellerTax?.taxRegime,
              sellerEstablishmentCode: part.sellerTax?.establishmentCode,
              buyerTaxIdType: start.buyerTax?.idType ?? 'cf',
              buyerTaxId: start.buyerTax?.taxId ?? 'CF',
              buyerTaxName: start.buyerTax?.name ?? '',
              netAmount: part.netAmount,
              taxAmount: part.taxAmount,
              totalAmount: part.totalAmount,
              currency: part.lines[0]?.currency,
              ...(start.buyerId === undefined
                ? {}
                : { buyerId: start.buyerId }),
              ...(atCounter(start) ? { channel: start.channel } : {}),
              ...(part.customer === undefined
                ? {}
                : {
                    customerId: part.customer.id,
                    customerName: part.customer.name,
                  }),
            };
          },
        },
        // The sale on account is charged once its order exists, so the
        // statement names the order — and before the commit point, so a
        // customer past their limit undoes the sale (ADR 0088 §4).
        {
          ref: 'sales.charge-account@2',
          when: (_context, _start, segment) => charged(segment),
          parameters: (_context, start, segment) => {
            const part = partOf(start.vendors, segment);
            return {
              organizationId: part.vendorId,
              customerId: part.customer?.id,
              // The storefront's verified buyer, whose link the charge
              // checks again (ADR 0093 §4); none at a counter.
              ...(start.channel.type === 'storefront' &&
              start.buyerId !== undefined
                ? { partyId: start.buyerId }
                : {}),
              amount: totalOf(part.lines),
              currency: part.lines[0]?.currency,
            };
          },
        },
      ],
    },
    {
      name: 'pay',
      steps: [
        {
          ref: 'payment.capture@4',
          when: (_context, start) => start.vendors.some(paysNow),
          parameters: (_context, start) => {
            const paying = start.vendors.filter(paysNow);
            return {
              currency: paying[0]?.lines[0]?.currency,
              paymentMethod: paying[0]?.paymentMethod,
              shares: paying.map(part => ({
                vendorId: part.vendorId,
                amount: totalOf(part.lines),
                taxableBase: part.netAmount,
                taxAmount: part.taxAmount,
                taxRegime: part.sellerTax?.taxRegime,
              })),
              ...(start.channel.id === undefined
                ? {}
                : { channelId: start.channel.id }),
            };
          },
        },
        {
          ref: 'flow.commit@1',
          when: (_context, start) => !start.vendors.some(paysNow),
        },
      ],
    },
    {
      name: 'fulfil',
      perSegment: true,
      steps: [
        {
          ref: 'stock.convert@3',
          when: (_context, _start, segment) => !byLink(segment),
          parameters: (_context, _start, segment) => ({
            organizationId: segment?.vendor,
          }),
        },
        // Recorded before the order is confirmed, as a counter capture is:
        // its `payment.captured` pays the order, documents it and settles it
        // as money the vendor holds (ADR 0088 §4).
        {
          ref: 'payment.record-account@1',
          when: (_context, _start, segment) => charged(segment),
          parameters: (_context, start, segment) => {
            const part = partOf(start.vendors, segment);
            return {
              groupId: start.groupId,
              vendorId: part.vendorId,
              amount: totalOf(part.lines),
              taxableBase: part.netAmount,
              taxAmount: part.taxAmount,
              taxRegime: part.sellerTax?.taxRegime,
              currency: part.lines[0]?.currency,
              tender: 'account',
            };
          },
        },
        {
          ref: 'order.confirm@2',
          when: (_context, _start, segment) => !byLink(segment),
        },
        // A link segment is committed and then waits: its order is marked
        // promised and unpaid until the seller confirms (ADR 0081 §2).
        {
          ref: 'order.await-payment@1',
          when: (_context, _start, segment) => byLink(segment),
          parameters: (_context, start) => ({
            paymentWindowMs: windowsOf(start).window,
          }),
        },
        {
          ref: 'fulfilment.open@6',
          when: (_context, start, segment) =>
            !byLink(segment) && !atCounter(start) && holds(segment, SHIPPING),
          parameters: openShipment,
        },
        {
          ref: 'order.mark-dispatched@2',
          when: (_context, start, segment) =>
            !byLink(segment) && atCounter(start),
        },
        {
          ref: 'order.close@2',
          when: (_context, start, segment) =>
            !byLink(segment) && atCounter(start),
          parameters: () => ({ outcome: 'fulfilled' }),
        },
      ],
    },
    {
      // The storefront buyer's receipt and their way back to it, by mail —
      // after the commit point, so a failed send retries rather than undoes a
      // sale (ADR 0076 §6). A counter sale has nobody to write to. Before any
      // link segment waits: the receipt is where the buyer finds the link.
      name: 'notify',
      steps: [
        {
          ref: 'order.notify-buyer@1',
          when: (_context, start) => !atCounter(start),
        },
      ],
    },
    {
      // A link segment waits for its seller's decision (ADR 0081 §2–4). The
      // order's status is the arbiter, so a timeout firing means a signal was
      // lost, and the flow strands for a person rather than deciding.
      name: 'await-payment',
      perSegment: true,
      steps: [
        {
          ref: `${AWAIT_PAYMENT}@3`,
          when: (_context, _start, segment) => byLink(segment),
          parameters: (_context, start, segment) => {
            const { window, grace } = windowsOf(start);
            return {
              correlation: paymentCorrelation(
                start.groupId,
                String(segment?.vendor),
              ),
              timeoutMs: window + grace,
              onTimeout: 'strand',
            };
          },
        },
      ],
    },
    {
      // Paid: what a card segment did at the commit point, now — for the order
      // as confirmed, which a seller's adjustment may have rewritten since the
      // start: every amount and line here is the wait's (ADR 0092 §5).
      name: 'paid',
      perSegment: true,
      on: { wait: AWAIT_PAYMENT, outcomes: [PAYMENT_OUTCOMES.confirmed] },
      steps: [
        {
          // The money the seller's acquirer took, recorded as a `link`
          // payment under the authorization number the wait was answered
          // with — so `payment.captured` reaches settlement and every module
          // keeping books, as a card capture's does (ADR 0081 §2, §5).
          ref: 'payment.record-confirmation@2',
          when: (_context, _start, segment) => byLink(segment),
          parameters: (_context, start, segment) => {
            const part = partOf(start.vendors, segment);
            return {
              groupId: start.groupId,
              vendorId: part.vendorId,
              taxRegime: part.sellerTax?.taxRegime,
              currency: part.lines[0]?.currency,
              tender: 'link',
            };
          },
        },
        {
          ref: 'stock.convert@3',
          when: (_context, _start, segment) => byLink(segment),
          parameters: (_context, _start, segment) => ({
            organizationId: segment?.vendor,
          }),
        },
        {
          ref: 'order.confirm@2',
          when: (_context, _start, segment) => byLink(segment),
        },
        {
          ref: 'fulfilment.open-confirmed@1',
          when: (_context, start, segment) =>
            byLink(segment) && !atCounter(start) && holds(segment, SHIPPING),
          parameters: openConfirmedShipment,
        },
        {
          ref: 'order.mark-dispatched@2',
          when: (_context, start, segment) =>
            byLink(segment) && atCounter(start),
        },
        {
          ref: 'order.close@2',
          when: (_context, start, segment) =>
            byLink(segment) && atCounter(start),
          parameters: () => ({ outcome: 'fulfilled' }),
        },
      ],
    },
    {
      // Never paid — the window lapsed or the buyer withdrew: the order is
      // already cancelled by that write, and its stock goes back on sale.
      name: 'unpaid',
      perSegment: true,
      on: { wait: AWAIT_PAYMENT, outcomes: [PAYMENT_OUTCOMES.cancelled] },
      steps: [
        {
          ref: 'stock.release@1',
          when: (_context, _start, segment) => byLink(segment),
          parameters: (_context, _start, segment) => ({
            organizationId: segment?.vendor,
          }),
        },
      ],
    },
  ],
};

/** One line a cancellation puts back. */
const ReturnedLine = openStruct({
  offeringId: Schema.NonEmptyString,
  /** The order line's unit: the goods go back in what they were sold in. */
  unit: Schema.Literals(SaleUnits),
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
  // What a presentation's line took from its base, or a kit's from each
  // component, as the order copied it.
  ...StockTaken,
});

/**
 * What a cancellation starts from — all of it stated by order-service from the
 * stored order, which is the authority on it: the order, its vendor, how it was
 * paid, the lines to put back, and whether a shipment was opened for it. The
 * vendor's entitlements are the coordinator's to verify, as for a checkout.
 */
export const CancellationStart = openStruct({
  orderId: Schema.NonEmptyString,
  vendorId: Schema.NonEmptyString,
  paymentMethod: Schema.Literals(PAYMENT_METHODS),
  lines: Schema.Array(ReturnedLine).check(Schema.isMinLength(1)),
  shipped: Schema.Boolean,
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
  buyerId: Schema.optionalKey(Schema.String),
  capabilityDigest: Schema.optionalKey(Schema.String),
});
export type CancellationStart = typeof CancellationStart.Type;

/** The order's id, and its shipment's — which is the same id (ADR 0070). */
const theOrder = (_context: unknown, start: CancellationStart) => ({
  orderId: start.orderId,
  shippingOrderId: start.orderId,
  organizationId: start.vendorId,
});

/**
 * Cancellation, one vendor order (ADR 0058, ADR 0070): hold its shipment so a
 * dispatch cannot race the cancel, claim the order, give the money back — the
 * pivot — or, for cash on delivery that took none, pass `flow.commit`; then put
 * the goods back, withdraw the shipment and close the order cancelled.
 */
export const cancellationRecipe: Recipe<CancellationStart> = {
  name: 'cancellation',
  input: CancellationStart,
  requiresCommitPoint: true,
  provides: { orderId: Schema.String, shippingOrderId: Schema.String },
  segments: start => [
    {
      vendor: start.vendorId,
      paymentMethod: start.paymentMethod,
      entitlements: start.entitlements ?? [],
    },
  ],
  lines: start => linesOf(start.lines),
  audience: (start, _context, flowId) =>
    audienceOf(flowId, [start.vendorId], start.capabilityDigest, start.buyerId),
  stages: [
    {
      name: 'lock',
      perSegment: true,
      steps: [
        {
          ref: 'fulfilment.hold@2',
          when: (_context, start) => start.shipped,
          parameters: theOrder,
        },
        { ref: 'order.claim-cancel@3', parameters: theOrder },
      ],
    },
    {
      name: 'refund',
      perSegment: true,
      steps: [
        {
          ref: 'payment.refund@3',
          when: (_context, start) => start.paymentMethod !== 'cod',
          parameters: (context, start) => ({
            ...theOrder(context, start),
            cause: 'cancellation',
          }),
        },
        {
          ref: 'flow.commit@1',
          when: (_context, start) => start.paymentMethod === 'cod',
        },
      ],
    },
    {
      name: 'restore',
      perSegment: true,
      steps: [
        {
          ref: 'stock.restore@5',
          parameters: (_context, start) => ({
            organizationId: start.vendorId,
            orderId: start.orderId,
            cause: 'cancellation',
          }),
        },
        {
          ref: 'fulfilment.withdraw@2',
          when: (_context, start) => start.shipped,
          parameters: theOrder,
        },
        {
          ref: 'order.close@2',
          parameters: (context, start) => ({
            ...theOrder(context, start),
            outcome: 'cancelled',
          }),
        },
      ],
    },
  ],
};

/**
 * What a delivery flow's waits are correlated with: its shipment. The
 * coordinator's `shipping-order.*` consumer signals by it, knowing the
 * shipment a vendor's report names and neither the flow nor its step names.
 */
export const deliveryCorrelation = (shippingOrderId: string) =>
  `delivery:${shippingOrderId}`;

/** A courier's report the delivery flow branches on, past its two waits. */
export const DELIVERY_OUTCOMES = {
  delivered: 'delivered',
  refused: 'refused',
  /** No report inside the delivery window — handled as a refusal. */
  unanswered: 'unanswered',
  returned: 'returned',
} as const;

/**
 * What a delivery starts from: the shipment as fulfilment-service stored it —
 * the authority on it — and, stated by the coordinator, the vendor's verified
 * entitlements and the two windows, which are configuration rows rather than
 * anything a caller says.
 */
export const DeliveryStart = openStruct({
  shippingOrderId: Schema.NonEmptyString,
  orderId: Schema.NonEmptyString,
  groupId: Schema.NonEmptyString,
  vendorId: Schema.NonEmptyString,
  paymentMethod: Schema.Literals(PAYMENT_METHODS),
  amountDue: Schema.Number,
  taxableBase: Schema.Number,
  taxAmount: Schema.Number,
  taxRegime: Schema.String,
  currency: Schema.NonEmptyString,
  lines: Schema.Array(ReturnedLine).check(Schema.isMinLength(1)),
  buyerId: Schema.optionalKey(Schema.String),
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
  awaitDeliveryMs: Millis,
  awaitReturnMs: Millis,
});
export type DeliveryStart = typeof DeliveryStart.Type;

const theShipment = (_context: unknown, start: DeliveryStart) => ({
  orderId: start.orderId,
  shippingOrderId: start.shippingOrderId,
  organizationId: start.vendorId,
});

const AWAIT_DELIVERY = 'fulfilment.await-delivery';
const AWAIT_RETURN = 'fulfilment.await-return';

/**
 * Delivery, one vendor order (ADR 0070): hand the parcel to the courier — the
 * pivot, after which nothing is undone — and mark the order dispatched; then
 * wait for the courier's report, for as long as the delivery window.
 *
 * - **Delivered**: record the cash a cash-on-delivery courier collected, and
 *   close the order fulfilled.
 * - **Refused, or no report in the window**: wait for the parcel to come
 *   back, put the goods back as a `return`, close the order cancelled, and
 *   give a card buyer their money back. A parcel that never comes back in the
 *   return window strands the flow for a person: nothing here can decide
 *   whether goods that are nowhere go back on the shelf.
 *
 * The refund is a retried step past the dispatch, not a pivot of its own: a
 * slip has one point of no return, and this one already passed it.
 */
export const deliveryRecipe: Recipe<DeliveryStart> = {
  name: 'delivery',
  input: DeliveryStart,
  requiresCommitPoint: true,
  provides: { orderId: Schema.String, shippingOrderId: Schema.String },
  segments: start => [
    {
      vendor: start.vendorId,
      paymentMethod: start.paymentMethod,
      entitlements: start.entitlements ?? [],
    },
  ],
  lines: start => linesOf(start.lines),
  audience: (start, _context, flowId) =>
    audienceOf(flowId, [start.vendorId], undefined, start.buyerId),
  stages: [
    {
      name: 'dispatch',
      perSegment: true,
      steps: [
        { ref: 'fulfilment.dispatch@3', parameters: theShipment },
        { ref: 'order.mark-shipped@1', parameters: theShipment },
      ],
    },
    {
      name: 'await',
      perSegment: true,
      steps: [
        {
          ref: `${AWAIT_DELIVERY}@3`,
          parameters: (context, start) => ({
            ...theShipment(context, start),
            correlation: deliveryCorrelation(start.shippingOrderId),
            timeoutMs: start.awaitDeliveryMs,
            onTimeout: { outcome: DELIVERY_OUTCOMES.unanswered },
          }),
        },
      ],
    },
    {
      name: 'delivered',
      perSegment: true,
      on: { wait: AWAIT_DELIVERY, outcomes: [DELIVERY_OUTCOMES.delivered] },
      steps: [
        {
          ref: 'payment.record-collection@2',
          when: (_context, start) => start.paymentMethod === 'cod',
          parameters: (_context, start) => ({
            groupId: start.groupId,
            orderId: start.orderId,
            vendorId: start.vendorId,
            amount: start.amountDue,
            taxableBase: start.taxableBase,
            taxAmount: start.taxAmount,
            taxRegime: start.taxRegime,
            currency: start.currency,
          }),
        },
        {
          ref: 'order.close@2',
          // Named apart from the return branch's close: a step's name is its
          // Activity's, and two steps of one slip may not share one.
          step: 'order.close-fulfilled',
          parameters: (context, start) => ({
            ...theShipment(context, start),
            outcome: 'fulfilled',
          }),
        },
      ],
    },
    {
      name: 'returned',
      perSegment: true,
      on: {
        wait: AWAIT_DELIVERY,
        outcomes: [DELIVERY_OUTCOMES.refused, DELIVERY_OUTCOMES.unanswered],
      },
      steps: [
        {
          ref: `${AWAIT_RETURN}@3`,
          parameters: (context, start) => ({
            ...theShipment(context, start),
            correlation: deliveryCorrelation(start.shippingOrderId),
            timeoutMs: start.awaitReturnMs,
            onTimeout: 'strand',
          }),
        },
        {
          ref: 'stock.restore@5',
          parameters: (_context, start) => ({
            organizationId: start.vendorId,
            orderId: start.orderId,
            cause: 'return',
          }),
        },
        {
          ref: 'order.close@2',
          step: 'order.close-cancelled',
          parameters: (context, start) => ({
            ...theShipment(context, start),
            outcome: 'cancelled',
          }),
        },
        {
          ref: 'payment.refund-after-delivery@2',
          when: (_context, start) => start.paymentMethod !== 'cod',
          // A parcel refused or returned undelivered cancels its order.
          parameters: (context, start) => ({
            ...theShipment(context, start),
            cause: 'cancellation',
          }),
        },
      ],
    },
  ],
};

/** One line of a return: where on the order, how much, its share, its stock. */
const ReturnLineStart = openStruct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  offeringId: Schema.NonEmptyString,
  name: Schema.String,
  /** The order line's unit: the goods go back in what they were sold in. */
  unit: Schema.Literals(SaleUnits),
  quantity: PositiveInt,
  prior: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  amount: Schema.Int,
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
  ...StockTaken,
});

/**
 * What a return starts from — all of it stated by order-service from the
 * stored order and the return it priced, the authority on both (ADR 0089):
 * the return's id, whose order, how it was paid, the customer an account
 * sale is credited to, the money and the lines.
 */
export const ReturnStart = openStruct({
  returnId: Schema.NonEmptyString,
  orderId: Schema.NonEmptyString,
  orderNumber: Schema.String,
  vendorId: Schema.NonEmptyString,
  paymentMethod: Schema.Literals(PAYMENT_METHODS),
  amount: PositiveInt,
  currency: Schema.NonEmptyString,
  reason: Schema.String,
  recordedBy: Schema.String,
  recordedAt: Schema.String,
  lines: Schema.Array(ReturnLineStart).check(Schema.isMinLength(1)),
  customerId: Schema.optionalKey(Schema.NonEmptyString),
  buyerId: Schema.optionalKey(Schema.String),
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * How the goods come back (ADR 0090 §3): handed in at the counter, or
   * collected by a courier — whose return then waits for them before any
   * money moves.
   */
  mode: Schema.Literals(['counter', 'pickup']),
  /** The buyer's request the return answers, when it answers one. */
  requestId: Schema.optionalKey(Schema.NonEmptyString),
  /** How long a pickup waits to be received: the coordinator's dial. */
  awaitPickupMs: Millis,
});
export type ReturnStart = typeof ReturnStart.Type;

/** A sale on account is credited back on the customer's account. */
const onCustomerAccount = (start: ReturnStart) =>
  onAccount(start.paymentMethod) && start.customerId !== undefined;

/** A pickup return names its courier by the return, never by a read. */
const thePickup = (_context: unknown, start: ReturnStart) => ({
  organizationId: start.vendorId,
  shippingOrderId: pickupIdOf(start.returnId),
});

const byCourier = (_context: unknown, start: ReturnStart) =>
  start.mode === 'pickup';
const handedIn = (_context: unknown, start: ReturnStart) =>
  start.mode === 'counter';

const AWAIT_PICKUP = 'fulfilment.await-pickup';

/** What a pickup return's wait is answered with: the goods, or nothing in time. */
export const PICKUP_OUTCOMES = {
  received: 'received',
  unanswered: 'unanswered',
} as const;

/** The return's share, given back by the sale's tender. */
const theRefund = (_context: unknown, start: ReturnStart) => ({
  orderId: start.orderId,
  amount: start.amount,
  cause: 'return',
  returnId: start.returnId,
});

/**
 * Put the goods back, credit a sale on account to its customer, and settle
 * the return — after a counter refund, or after a collected one's. Each
 * branch names its steps apart: a step's name is its Activity's, and two
 * steps of one slip may not share one.
 */
const settled = (
  suffix: string,
  when: (context: unknown, start: ReturnStart) => boolean,
) => [
  {
    ref: 'stock.restore@5',
    ...(suffix === '' ? {} : { step: `stock.restore${suffix}` }),
    when,
    parameters: (_context: unknown, start: ReturnStart) => ({
      organizationId: start.vendorId,
      orderId: start.orderId,
      cause: 'return',
    }),
  },
  {
    ref: 'sales.credit-account@1',
    ...(suffix === '' ? {} : { step: `sales.credit-account${suffix}` }),
    when: (context: unknown, start: ReturnStart) =>
      when(context, start) && onCustomerAccount(start),
    parameters: (_context: unknown, start: ReturnStart) => ({
      organizationId: start.vendorId,
      customerId: start.customerId,
      orderId: start.orderId,
      orderNumber: start.orderNumber,
      returnId: start.returnId,
      amount: start.amount,
      currency: start.currency,
    }),
  },
  {
    ref: 'order.settle-return@1',
    ...(suffix === '' ? {} : { step: `order.settle-return${suffix}` }),
    when,
    parameters: (_context: unknown, start: ReturnStart) => ({
      returnId: start.returnId,
    }),
  },
];

/**
 * A return, of part of one fulfilled vendor order or all of it (ADR 0089):
 * claim the lines, give their share back by the sale's tender — the pivot —
 * then put the goods back, credit a sale on account to its customer, and
 * settle the return, which announces `order.returned`.
 *
 * A return a courier collects (ADR 0090 §5) sends the courier instead — its
 * pivot — and waits for the goods to be received before any money moves: on
 * `received` it refunds and settles exactly as a counter return does, rolled
 * forward; a pickup never received inside the window is withdrawn and its
 * claim released. One the courier holds and never delivers cannot be
 * withdrawn, and strands for a person.
 */
export const returnRecipe: Recipe<ReturnStart> = {
  name: 'return',
  input: ReturnStart,
  requiresCommitPoint: true,
  provides: { orderId: Schema.String },
  segments: start => [
    {
      vendor: start.vendorId,
      paymentMethod: start.paymentMethod,
      entitlements: start.entitlements ?? [],
    },
  ],
  lines: start => linesOf(start.lines),
  audience: (start, _context, flowId) =>
    audienceOf(flowId, [start.vendorId], undefined, start.buyerId),
  stages: [
    {
      name: 'claim',
      perSegment: true,
      steps: [
        {
          ref: 'order.claim-return@1',
          parameters: (_context, start) => ({
            returnId: start.returnId,
            orderId: start.orderId,
            reason: start.reason,
            recordedBy: start.recordedBy,
            recordedAt: start.recordedAt,
            lines: start.lines,
          }),
        },
      ],
    },
    // A counter return: the goods are in hand, so the refund is the pivot.
    {
      name: 'refund',
      perSegment: true,
      steps: [
        {
          ref: 'payment.refund@3',
          when: handedIn,
          parameters: theRefund,
        },
      ],
    },
    {
      name: 'restore',
      perSegment: true,
      steps: settled('', handedIn),
    },
    // A pickup return: the courier is the pivot, and the money waits for the
    // goods.
    {
      name: 'pickup',
      perSegment: true,
      steps: [
        {
          ref: 'fulfilment.open-pickup@1',
          when: byCourier,
          parameters: (_context, start) => ({
            ...thePickup(undefined, start),
            orderId: start.orderId,
            returnId: start.returnId,
            lines: start.lines.map(line => ({
              offeringId: line.offeringId,
              name: line.name,
              unit: line.unit,
              quantity: line.quantity,
            })),
          }),
        },
        {
          ref: `${AWAIT_PICKUP}@1`,
          when: byCourier,
          parameters: (_context, start) => ({
            ...thePickup(undefined, start),
            correlation: deliveryCorrelation(pickupIdOf(start.returnId)),
            timeoutMs: start.awaitPickupMs,
            onTimeout: { outcome: PICKUP_OUTCOMES.unanswered },
          }),
        },
      ],
    },
    {
      name: 'collected',
      perSegment: true,
      on: { wait: AWAIT_PICKUP, outcomes: [PICKUP_OUTCOMES.received] },
      steps: [
        {
          ref: 'payment.refund-after-delivery@2',
          when: byCourier,
          parameters: theRefund,
        },
        ...settled('-collected', byCourier),
      ],
    },
    {
      name: 'uncollected',
      perSegment: true,
      on: { wait: AWAIT_PICKUP, outcomes: [PICKUP_OUTCOMES.unanswered] },
      steps: [
        {
          ref: 'fulfilment.withdraw@2',
          when: byCourier,
          parameters: thePickup,
        },
        {
          ref: 'order.release-return@1',
          when: byCourier,
          parameters: (_context, start) => ({ returnId: start.returnId }),
        },
      ],
    },
  ],
};

/** One line of the order an adjustment rewrites, as order-service states it. */
const AdjustmentLineStart = openStruct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The quantity the line will hold: measured, or as placed. */
  quantity: PositiveInt,
  lineTotal: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  taxTreatment: Schema.Literals(['taxed', 'exempt']),
  /** A line the seller measured: its hold, and what it held before. */
  moved: Schema.optionalKey(
    openStruct({
      offeringId: Schema.NonEmptyString,
      unit: Schema.Literals(SaleUnits),
      /** What the checkout named the line's hold by. */
      reference: Schema.NonEmptyString,
      from: PositiveInt,
    }),
  ),
});

/** A line of the document as the coordinator taxed it. */
const TaxedAdjustedLine = openStruct({
  itemIndex: Schema.Int,
  quantity: PositiveInt,
  lineTotal: Schema.Int,
  taxableBase: Schema.Int,
  taxAmount: Schema.Int,
  taxRate: Schema.Int,
});

/**
 * What an adjustment starts from (ADR 0092 §4): order-service states the
 * order, the adjustment and every line of its document from the stored order;
 * the coordinator states the vendor's entitlements and the document re-taxed
 * under the seller's regime, overwriting whatever the caller sent.
 */
export const AdjustmentStart = openStruct({
  orderId: Schema.NonEmptyString,
  adjustmentId: Schema.NonEmptyString,
  vendorId: Schema.NonEmptyString,
  groupId: Schema.NonEmptyString,
  currency: Schema.NonEmptyString,
  taxRegime: Schema.String,
  linesRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lines: Schema.Array(AdjustmentLineStart).check(Schema.isMinLength(1)),
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
  buyerId: Schema.optionalKey(Schema.String),
  capabilityDigest: Schema.optionalKey(Schema.String),
  document: openStruct({
    lines: Schema.Array(TaxedAdjustedLine).check(Schema.isMinLength(1)),
    netAmount: Schema.Int,
    taxAmount: Schema.Int,
    totalAmount: Schema.Int,
  }),
});
export type AdjustmentStart = typeof AdjustmentStart.Type;

/** The order and the adjustment every step names. */
const theAdjustment = (_context: unknown, start: AdjustmentStart) => ({
  orderId: start.orderId,
  adjustmentId: start.adjustmentId,
});

/**
 * A seller's adjustment of measured lines, accepted by the buyer before
 * payment (ADR 0092 §4): claim it, so nothing replaces it and the payment
 * waits; resize each measured line's hold — refused if growth outruns the
 * stock, or the hold ended; then rewrite the order's lines and document, its
 * commit point. A refusal anywhere before it gives each hold its old size
 * back and marks the adjustment `failed`; the order stands as placed.
 */
export const adjustmentRecipe: Recipe<AdjustmentStart> = {
  name: 'adjustment',
  input: AdjustmentStart,
  requiresCommitPoint: true,
  segments: start => [
    { vendor: start.vendorId, entitlements: start.entitlements ?? [] },
  ],
  lines: start =>
    start.lines.flatMap(line =>
      line.moved === undefined
        ? []
        : [
            {
              key: `line-${String(line.itemIndex)}`,
              parameters: {
                reference: line.moved.reference,
                from: line.moved.from,
                to: line.quantity,
              },
            },
          ],
    ),
  audience: (start, _context, flowId) =>
    audienceOf(flowId, [start.vendorId], start.capabilityDigest, start.buyerId),
  stages: [
    {
      name: 'claim',
      perSegment: true,
      steps: [{ ref: 'order.claim-adjustment@1', parameters: theAdjustment }],
    },
    {
      name: 'resize',
      perSegment: true,
      steps: [
        {
          ref: 'stock.resize@1',
          parameters: (_context, start) => ({
            organizationId: start.vendorId,
          }),
        },
      ],
    },
    {
      name: 'apply',
      perSegment: true,
      steps: [
        {
          ref: 'order.apply-adjustment@1',
          parameters: (_context, start) => ({
            ...theAdjustment(undefined, start),
            linesRevision: start.linesRevision,
            ...start.document,
          }),
        },
      ],
    },
  ],
};

/** Every recipe, by name — what `$metadata` resolves a verb's recipe against. */
export const FLOW_RECIPES = {
  checkout: checkoutRecipe,
  cancellation: cancellationRecipe,
  delivery: deliveryRecipe,
  return: returnRecipe,
  adjustment: adjustmentRecipe,
} as const;
