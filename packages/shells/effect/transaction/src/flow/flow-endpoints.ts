import type { Permission } from '@entifix/authz';
import { Unresolvable } from '@entifix/business';
import { IdempotencyKeyTag } from '@entifix/business';
import { compose, type Recipe } from '@entifix/business/compose';
import {
  CompositionRefused,
  FlowRequirementsUnmet,
} from '@entifix/business/flow';
import { verifiedContext } from '@entifix/business/verified';
import {
  defineEndpoint,
  DuplicateKey,
  implement,
  Invalid,
  JsonBody,
  makeEnvelope,
  Overloaded,
  StaleRevision,
  Unauthenticated,
  UpstreamUnavailable,
} from '@entifix/core';
import { FlowEngineTag } from '@entifix/transactions';
import {
  BuyerNotLinked,
  OfferingHeld,
  VendorDoesNotShip,
  VendorDoesNotTakeLinks,
  VendorSuspended,
} from '@r10c/business-ts-flow-contracts';
import { confirmedBySeller } from '@r10c/business-ts-sales-vocabulary';
import {
  isTaxTreatment,
  taxDocument,
  taxRuleOf,
  type TaxRules,
  type TaxTreatment,
} from '@r10c/business-ts-tax-policy';
import {
  adjustmentRecipe,
  cancellationRecipe,
  checkoutRecipe,
  deliveryRecipe,
  flowCatalog,
  returnRecipe,
} from '@r10c/shells-effect-flow-catalog';
import { Effect } from 'effect';

import { verifiedBuyerCheckout } from './buyer-terms.js';
import {
  buyerTaxOfStart,
  type SellerRecord,
  taxedPart,
  TaxRulesTag,
} from './checkout-tax.js';
import { pricedPart, totalsOf } from './checkout-totals.js';
import {
  DeliveryDialsTag,
  type FlowDials,
  PaymentDialsTag,
} from './delivery-dials.js';
import { entitlementsBySeller, VendorFactsTag } from './vendor-facts.js';

type Body = Readonly<Record<string, unknown>>;

/** The entitlement a vendor holds to ship what it sells. */
const SHIPPING_ENTITLEMENT = 'shipping-order-management';

const recordOf = (value: unknown): Body | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Body)
    : undefined;

const isString = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

/**
 * One flow a caller may start, and what the coordinator states into its start
 * input before composing: the vendors' entitlements as it verified them, for a
 * checkout the group's id, which is the flow's own (ADR 0069), and for a
 * delivery the windows it waits in, which are configuration. Whatever the
 * caller sent for any of them is overwritten.
 */
type Sellers = ReadonlyMap<string, SellerRecord | undefined>;

interface FlowStart {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each recipe has its own input
  readonly recipe: Recipe<any>;
  readonly permission: Permission;
  readonly vendorsOf: (input: Body) => readonly string[];
  /**
   * The offerings a start sells, whose holds are read beside its sellers and
   * handed to its refusal as its {@link Standing} (ADR 0099); none for a flow
   * that sells none.
   */
  readonly offeringsOf?: (input: Body) => readonly string[];
  readonly state: (
    input: Body,
    entitlements: ReadonlyMap<string, readonly string[]>,
    flowId: string,
    dials: FlowDials,
    sellers: Sellers,
    rules: TaxRules,
  ) => Body;
  /** A refusal what the coordinator verified decides before anything is composed. */
  readonly refusal?: (
    input: Body,
    entitlements: ReadonlyMap<string, readonly string[]>,
    sellers: Sellers,
    rules: TaxRules,
    standing: Standing,
  ) =>
    | VendorDoesNotShip
    | VendorDoesNotTakeLinks
    | VendorSuspended
    | OfferingHeld
    | Invalid
    | undefined;
}

/**
 * What the operator has taken out of selling among a start's own sellers and
 * offerings: the sellers suspended (ADR 0097), which the served vendor read
 * never names, and the offerings held (ADR 0099).
 */
interface Standing {
  readonly suspended: readonly string[];
  readonly held: readonly string[];
}

/** An adjustment's lines, each with its gross and its treatment. */
const adjustedLinesOf = (input: Body) =>
  Array.isArray(input['lines'])
    ? (input['lines'] as unknown[]).flatMap(line => {
        const found = recordOf(line);
        return found !== undefined &&
          Number.isSafeInteger(found['lineTotal']) &&
          isTaxTreatment(found['taxTreatment'])
          ? [found]
          : [];
      })
    : [];

/**
 * The adjusted order's document, taxed as a checkout's is (ADR 0078 §6): one
 * document tax apportioned over its taxed lines. Only ever called for a
 * regime the refusal found a rule for.
 */
const documentOf = (
  lines: readonly Body[],
  rule: ReturnType<typeof taxRuleOf>,
) => {
  const taxed = taxDocument(
    lines.map(line => ({
      gross: line['lineTotal'] as number,
      treatment: line['taxTreatment'] as TaxTreatment,
    })),
    rule as NonNullable<typeof rule>,
  );
  return {
    lines: lines.map((line, index) => ({
      itemIndex: line['itemIndex'],
      quantity: line['quantity'],
      lineTotal: line['lineTotal'],
      ...taxed.lines[index],
    })),
    netAmount: taxed.netAmount,
    taxAmount: taxed.taxAmount,
    totalAmount: taxed.totalAmount,
  };
};

const vendorPartsOf = (input: Body): readonly Body[] =>
  Array.isArray(input['vendors'])
    ? (input['vendors'] as unknown[]).flatMap(part => {
        const found = recordOf(part);
        return found === undefined ? [] : [found];
      })
    : [];

/**
 * Both start on `order-management:product-order:write`, the permission the
 * saga coordinator's two definitions ran on: a flow that writes orders is
 * started by whoever may have them written, and neither adds an entry to
 * `SERVICE_CROSSING_PERMISSIONS`.
 */
export const FLOW_STARTS = {
  checkout: {
    recipe: checkoutRecipe,
    permission: 'order-management:product-order:write' as Permission,
    vendorsOf: input =>
      vendorPartsOf(input)
        .map(part => part['vendorId'])
        .filter(isString),
    offeringsOf: input =>
      vendorPartsOf(input).flatMap(part =>
        (Array.isArray(part['lines']) ? (part['lines'] as unknown[]) : [])
          .map(line => recordOf(line)?.['offeringId'])
          .filter(isString),
      ),
    // The coordinator states what it verified: each line's total and the
    // checkout's totals, each vendor's entitlements, the seller's fiscal
    // identity and each line's tax, and the buyer's fiscal identity
    // normalized (ADR 0078 §6, ADR 0082 §6). None is the caller's word.
    state: (input, entitlements, flowId, dials, sellers, rules) => {
      const buyerTax = buyerTaxOfStart(input);
      // The caller's own statement never survives: only the normalized one.
      const { buyerTax: _stated, ...rest } = input;
      const priced = vendorPartsOf(input).map(pricedPart);
      return {
        ...rest,
        groupId: flowId,
        // How long a payment-link segment waits, and the grace either side —
        // configuration, never the caller's (ADR 0081 §3).
        paymentWindowMs: dials.paymentWindowMs,
        paymentGraceMs: dials.paymentGraceMs,
        ...(buyerTax.ok ? { buyerTax: buyerTax.value } : {}),
        totals: totalsOf(priced),
        vendors: priced.map(part => ({
          ...taxedPart(part, sellers.get(String(part['vendorId'])), rules),
          entitlements: entitlements.get(String(part['vendorId'])) ?? [],
        })),
      };
    },
    // A storefront sale is shipped, so a seller who does not ship is refused
    // here rather than becoming an order nothing will move (ADR 0076 §3); a
    // buyer's NIT that does not validate is refused before anything runs.
    refusal: (input, entitlements, sellers, _rules, { suspended, held }) => {
      const buyerTax = buyerTaxOfStart(input);
      if (!buyerTax.ok) return buyerTax.refusal;
      // A seller the operator suspended sells nothing, through any channel,
      // by what the published vendor projection says (ADR 0097).
      const [stopped] = suspended;
      if (stopped !== undefined) return new VendorSuspended({ vendorId: stopped });
      // A seller paid by link must take links, by what the published vendor
      // says rather than the caller (ADR 0081 §1).
      const unlinked = vendorPartsOf(input).find(
        part =>
          isString(part['paymentMethod']) &&
          confirmedBySeller(part['paymentMethod']) &&
          sellers.get(String(part['vendorId']))?.['acceptsLink'] !== true,
      );
      if (unlinked !== undefined) {
        return new VendorDoesNotTakeLinks({
          vendorId: String(unlinked['vendorId']),
        });
      }
      // An offering the operator holds sells nothing, through any channel,
      // by the hold record the published catalog keeps (ADR 0099).
      const [onHold] = held;
      if (onHold !== undefined) return new OfferingHeld({ offeringId: onHold });
      if (recordOf(input['channel'])?.['type'] !== 'storefront')
        return undefined;
      // A part naming no vendor is the start's decoding to refuse, not this.
      const stranded = vendorPartsOf(input)
        .map(part => part['vendorId'])
        .filter(isString)
        .find(
          vendorId =>
            !(entitlements.get(vendorId) ?? []).includes(SHIPPING_ENTITLEMENT),
        );
      return stranded === undefined
        ? undefined
        : new VendorDoesNotShip({ vendorId: stranded });
    },
  },
  cancellation: {
    recipe: cancellationRecipe,
    permission: 'order-management:product-order:write' as Permission,
    vendorsOf: input => [input['vendorId']].filter(isString),
    state: (input, entitlements) => {
      const verified = entitlements.get(String(input['vendorId'])) ?? [];
      return {
        ...input,
        entitlements: verified,
        // A shipment exists only where the order shipped and the vendor
        // ships at all: a checkout opens none for a vendor not provisioned
        // to, so a hold on it would refuse a cancellation for nothing.
        shipped:
          input['shipped'] === true && verified.includes(SHIPPING_ENTITLEMENT),
      };
    },
  },
  /**
   * Started by fulfilment-service when a vendor dispatches, from the shipment
   * it stores. On `dispatch-step`, the crossing permission of the pivot the
   * flow runs: whoever may have a parcel dispatched may start its delivery,
   * and no new line joins `SERVICE_CROSSING_PERMISSIONS`.
   */
  delivery: {
    recipe: deliveryRecipe,
    permission:
      'shipping-order-management:shipping-order:dispatch-step' as Permission,
    vendorsOf: input => [input['vendorId']].filter(isString),
    state: (input, entitlements, _flowId, dials) => ({
      ...input,
      entitlements: entitlements.get(String(input['vendorId'])) ?? [],
      awaitDeliveryMs: dials.awaitDeliveryMs,
      awaitReturnMs: dials.awaitReturnMs,
    }),
  },
  /**
   * Started by order-service when a vendor records a return (ADR 0089), from
   * the stored order and the return it priced. On
   * `order-management:product-order:write`, as a cancellation is: a flow that
   * moves an order is started by whoever may have it moved, and no new line
   * joins `SERVICE_CROSSING_PERMISSIONS`. A pickup return's window is the
   * coordinator's dial, never the caller's (ADR 0090 §5).
   */
  return: {
    recipe: returnRecipe,
    permission: 'order-management:product-order:write' as Permission,
    vendorsOf: input => [input['vendorId']].filter(isString),
    state: (input, entitlements, _flowId, dials) => ({
      ...input,
      entitlements: entitlements.get(String(input['vendorId'])) ?? [],
      awaitPickupMs: dials.awaitPickupMs,
    }),
  },
  /**
   * Started by order-service when a buyer accepts a seller's adjustment
   * (ADR 0092 §4), from the stored order. On
   * `order-management:product-order:write`, as a return is. The coordinator
   * re-taxes the whole document under the seller's regime — the tax a line
   * owes moves with every other line's — so the document is never the
   * caller's word, and a regime it holds no rule for is refused.
   */
  adjustment: {
    recipe: adjustmentRecipe,
    permission: 'order-management:product-order:write' as Permission,
    vendorsOf: input => [input['vendorId']].filter(isString),
    state: (input, entitlements, _flowId, _dials, _sellers, rules) => ({
      ...input,
      entitlements: entitlements.get(String(input['vendorId'])) ?? [],
      document: documentOf(
        adjustedLinesOf(input),
        taxRuleOf(rules, input['taxRegime']),
      ),
    }),
    refusal: (input, _entitlements, _sellers, rules) =>
      taxRuleOf(rules, input['taxRegime']) === undefined ||
      adjustedLinesOf(input).length === 0
        ? new Invalid({
            errors: [
              {
                pointer: '/taxRegime',
                detail:
                  'an adjustment names the seller’s regime and every line of its document',
                code: 'invalidFlowInput',
              },
            ],
          })
        : undefined,
  },
} as const satisfies Readonly<Record<string, FlowStart>>;

/**
 * The coordinator's own verified context. A crossing caller is a service, not
 * a person: it holds no role and no entitlement, so everything a step
 * requires is met — or not — by the vendor segment it runs in.
 */
const COORDINATOR = verifiedContext({
  entitlements: [],
  roles: [],
  flags: [],
  config: {},
});

/** Where a started flow is followed: its status read and the push stream. */
const linksOf = (flowId: string) => [
  { rel: 'status' as const, href: `/api/realtime/flow/${flowId}` },
  { rel: 'stream' as const, href: '/api/realtime/stream' },
];

const startEndpoint = (name: keyof typeof FLOW_STARTS) => {
  const start: FlowStart = FLOW_STARTS[name];
  return implement(
    defineEndpoint({
      name: `start-${name}`,
      method: 'POST',
      path: `/api/flow/${name}`,
      payload: JsonBody,
      success: JsonBody,
      errors: [
        Invalid,
        CompositionRefused,
        FlowRequirementsUnmet,
        Unresolvable,
        UpstreamUnavailable,
        Overloaded,
        // A store's answer to a registration it could not make twice.
        DuplicateKey,
        StaleRevision,
        VendorDoesNotShip,
        VendorDoesNotTakeLinks,
        VendorSuspended,
        OfferingHeld,
        // A storefront buyer whose token does not verify, or who asks for
        // credit at a vendor whose customer they are not (ADR 0093 §4).
        Unauthenticated,
        BuyerNotLinked,
      ],
      guard: {
        kind: 'crossing',
        permission: start.permission,
        organization: false,
      },
      // The engine's registration of the key is the claim: a repeated key
      // answers the flow the first start began, so nothing else records it.
      idempotent: 'unit',
      accepted: true,
    }),
    ({ payload }) =>
      Effect.gen(function* () {
        const key = yield* IdempotencyKeyTag;
        // A storefront checkout's buyer is the verified token's, and their
        // credit and prices the vendor's answer (ADR 0093 §4).
        const body = recordOf(payload) ?? {};
        const input =
          name === 'checkout' ? yield* verifiedBuyerCheckout(body) : body;
        const facts = yield* VendorFactsTag;
        const dials = {
          ...(yield* DeliveryDialsTag),
          ...(yield* PaymentDialsTag),
        };
        const rules = yield* TaxRulesTag;
        // Three reads of the published catalog, none waiting on another.
        const vendorIds = start.vendorsOf(input);
        const [sellers, suspended, held] = yield* Effect.all(
          [
            facts.sellersOf(vendorIds),
            facts.suspendedAmong(vendorIds),
            facts.heldAmong(start.offeringsOf?.(input) ?? []),
          ],
          { concurrency: 'unbounded' },
        );
        const entitlements = entitlementsBySeller(sellers);
        const refused = start.refusal?.(
          input,
          entitlements,
          sellers,
          rules,
          { suspended, held },
        );
        if (refused !== undefined) return yield* refused;
        const flowId = globalThis.crypto.randomUUID();
        const slip = yield* compose(
          start.recipe,
          flowCatalog,
          COORDINATOR,
          recordOf(payload) === undefined
            ? payload
            : start.state(input, entitlements, flowId, dials, sellers, rules),
          { flowId, composedAt: new Date().toISOString() },
        );
        const engine = yield* FlowEngineTag;
        const started = yield* engine.start(slip, key);
        return makeEnvelope('flowAccepted', name, {
          flowId: started.flowId,
          links: linksOf(started.flowId),
        });
      }),
  );
};

/**
 * `POST /api/flow/checkout`, `/cancellation`, `/delivery`, `/return` and
 * `/adjustment` — a flow
 * started, answered `202` with what to follow, never with its outcome
 * (ADR 0066, ADR 0073). One endpoint per recipe so each carries its own
 * permission; the coordinator composes from what it verified, validates, and
 * hands the slip to the engine.
 */
export const flowStartEndpoints = [
  startEndpoint('checkout'),
  startEndpoint('cancellation'),
  startEndpoint('delivery'),
  startEndpoint('return'),
  startEndpoint('adjustment'),
] as const;
