'use client';

import { type EntityRepositoryTag, loadUCFactory } from '@entifix/business';
import {
  assertWizardDefinition,
  emptyWizardState,
  type EntityRowDraft,
  type FilterGroup,
  type Locale,
  newRowKey,
  readStepDraft,
  readStepIds,
  ROW_KEY,
  type WizardDefinition,
} from '@entifix/core';
import {
  LocaleLink,
  useFollowWizardStepUrl,
  useWizardDraft,
  useWizardStepUrl,
} from '@entifix/next-shell';
import {
  Alert,
  Button,
  Card,
  Cluster,
  Money,
  QuantityInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  useLocale,
  useTranslateKey,
  useUiPreference,
  Wizard,
} from '@entifix/react-controls';
import {
  useDataLoading,
  usePendingFlowStore,
} from '@entifix/react-integration';
import { UNIVERSAL_DEVICE_MODEL } from '@r10c/business-ts-catalog-contracts';
import {
  boughtTogether,
  COMPANIONS_LIMIT,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import {
  COUNTER_TENDERS,
  Customer,
  type CustomerPrice,
  customerPriceOf,
  SalesChannel,
} from '@r10c/business-ts-sales-management';
import {
  formatQuantity,
  lineTotal,
  quantityMaximum,
  SALE_UNIT_SYMBOL_KEY,
  saleLineRefusal,
  type SaleUnit,
  saleUnitScale,
  tieredPrice,
} from '@r10c/business-ts-sales-vocabulary';
import { useCallback, useEffect, useRef, useState } from 'react';

import { COUNTER_SALE_SURFACE } from '../sales-surfaces';
import {
  useSalesAdapters,
  useSalesScope,
  useSalesVendor,
} from './sales-context';

/**
 * The till's step graph.
 *
 * Three `custom` steps and a summary, which is the shape `assertWizardDefinition`
 * requires: a flow must end on exactly one summary, because committing without
 * the operator seeing what they answered is what #111 recorded as not optional.
 * Here that matters more than in an authoring wizard — the last step takes
 * money.
 *
 * `custom` rather than `form` for all three: a step's `form` kind is one
 * `useEntityForm` over part of *an entity*, and none of these edits an entity.
 * The channel is a reference to another record, the lines are rows priced from a
 * projection, and the payment method is one member of a `Payment` this browser
 * never constructs ([ADR 0045](../../../../../docs/adr/0045-the-wizard-a-step-graph-and-a-submit-that-hands-off.md)).
 */
export const COUNTER_SALE_WIZARD: WizardDefinition = {
  key: COUNTER_SALE_SURFACE.key,
  steps: [
    {
      id: 'channel',
      kind: 'custom',
      labelKey: 'r10c:sales.counterSale.steps.channel',
      to: ['lines'],
    },
    {
      id: 'lines',
      kind: 'custom',
      labelKey: 'r10c:sales.counterSale.steps.lines',
      to: ['payment'],
    },
    {
      id: 'payment',
      kind: 'custom',
      labelKey: 'r10c:sales.counterSale.steps.payment',
      to: ['summary'],
    },
    {
      id: 'summary',
      kind: 'summary',
      labelKey: 'r10c:sales.counterSale.steps.summary',
      to: [],
    },
  ],
};

assertWizardDefinition(COUNTER_SALE_WIZARD);

/** Where the flow begins — the first step declared, stated once. */
const ENTRY_STEP = 'channel';

/**
 * The most channels a till offers as one row of buttons.
 *
 * Past five a segmented row wraps or truncates, and a select is the better
 * control; at five or fewer every choice is visible and one tap away.
 */
export const SEGMENTED_CHANNEL_LIMIT = 5;

/**
 * The preference a till's last channel is remembered under, per scope.
 *
 * `undefined` without a scope: an unscoped key would be shared by every
 * principal and organization this browser has held.
 */
export const lastChannelKey = (
  scope: string | undefined,
): string | undefined =>
  scope === undefined ? undefined : `sales.counter-sale.last-channel:${scope}`;

/**
 * What a scan adds by itself: a piece sold one at a time, where a scanner's
 * code is the whole answer. A measured offering — cable by the metre — is
 * picked, and its quantity asked for.
 */
export const scanAddsOne = (offering: {
  readonly saleUnit: SaleUnit;
  readonly quantityStep: number;
  readonly quantityMinimum: number;
}): boolean =>
  saleUnitScale(offering.saleUnit) === 0 &&
  offering.quantityStep === 1 &&
  offering.quantityMinimum <= 1;

/** The order a till sale wrote, as its done state names it. */
export interface SoldOrder {
  readonly id: string;
  readonly number: string;
  readonly totalAmount: number;
  readonly currency: string;
}

/**
 * How the buyer is documented: consumidor final unless they give a NIT or a
 * CUI. Validated by sales-service and again by the coordinator, under the same
 * codes the storefront shows (ADR 0078 §6).
 */
const TAX_ID_TYPES = ['cf', 'nit', 'cui'] as const;

/** One line of the sale, as the draft carries it — every value a string. */
interface Line {
  readonly key: string;
  readonly offeringId: string;
  readonly name: string;
  readonly amount: number;
  readonly currency: string;
  readonly quantity: number;
}

/**
 * The lines a stored draft holds.
 *
 * ⚠️ **Every member is defaulted, because a draft is not trusted.** What comes
 * back from IndexedDB was written by whatever build was running then — ADR 0032's
 * rule — so a row missing a member restores as an empty one rather than as
 * `undefined` reaching an input and flipping it from controlled to
 * uncontrolled mid-render.
 */
export const readLines = (rows: readonly EntityRowDraft[]): readonly Line[] =>
  rows.map(row => ({
    key: row[ROW_KEY] ?? newRowKey(),
    offeringId: row['offeringId'] ?? '',
    name: row['name'] ?? '',
    amount: Number(row['amount'] ?? '0'),
    currency: row['currency'] ?? '',
    quantity: Number(row['quantity'] ?? '0'),
  }));

const writeLines = (lines: readonly Line[]): EntityRowDraft[] =>
  lines.map(line => ({
    [ROW_KEY]: line.key,
    offeringId: line.offeringId,
    name: line.name,
    amount: String(line.amount),
    currency: line.currency,
    quantity: String(line.quantity),
  }));

/**
 * What a line will cost, previewed by `lineTotal` over the offering's live
 * published terms at the volume price its quantity reaches (ADR 0082 §8), or
 * the customer's own price where it is lower (ADR 0088 §2) —
 * never the draft's, which is not trusted (ADR 0032), and never a price times
 * a quantity here. sales-service prices it again from the
 * projection, and its figure is the one charged (ADR 0082 §6). A line whose
 * offering is no longer listed previews as nothing: it cannot be sold.
 */
export const previewOf = (
  line: Line,
  offerings: readonly PublishedOffering[],
  prices?: readonly CustomerPrice[],
): number => {
  const offering = offerings.find(
    candidate => candidate.offeringId === line.offeringId,
  );
  return offering === undefined
    ? 0
    : lineTotal({
        amount: customerPriceOf(
          offering,
          line.quantity,
          prices,
          line.offeringId,
        ).amount,
        pricePer: offering.pricePer,
        quantity: line.quantity,
        saleUnit: offering.saleUnit,
      });
};

/**
 * A line's quantity with its unit, by its offering's live terms: "3.5 m". A
 * line whose offering is no longer listed shows its bare number — it cannot be
 * sold, and the draft's own word for its unit is not trusted (ADR 0032).
 */
export const quantityTextOf = (
  line: Line,
  offerings: readonly PublishedOffering[],
  locale: Locale,
  translateKey: (key: string) => string,
): string => {
  const offering = offerings.find(
    candidate => candidate.offeringId === line.offeringId,
  );
  return offering === undefined
    ? String(line.quantity)
    : `${formatQuantity(line.quantity, offering.saleUnit, locale)} ${translateKey(
        `${SALE_UNIT_SYMBOL_KEY}.${offering.saleUnit}`,
      )}`;
};

const totalOf = (
  lines: readonly Line[],
  offerings: readonly PublishedOffering[],
  prices?: readonly CustomerPrice[],
): number =>
  lines.reduce((sum, line) => sum + previewOf(line, offerings, prices), 0);

/**
 * What the till's product list reads: the vendor's own published offerings,
 * narrowed by every word typed — a name, a code — as the storefront search
 * matches them (#774). Without a vendor, the words alone.
 */
export const tillFiltering = (
  vendorId: string | undefined,
  search: string,
): FilterGroup<PublishedOffering> | undefined => {
  const words = search
    .trim()
    .split(/\s+/)
    .filter(word => word !== '');
  const values = [
    ...(vendorId === undefined
      ? []
      : [
          {
            property: 'vendorId' as const,
            operator: 'eq' as const,
            value: vendorId,
          },
        ]),
    ...words.map(word => ({
      property: 'searchText' as const,
      operator: 'like' as const,
      value: word,
    })),
  ];
  return values.length === 0 ? undefined : { operator: 'and', values };
};

/** How many customers the till lists for what was typed. */
export const CUSTOMER_CHOICES = 20;

/** The vendor's active customers whose name holds every word typed. */
export const customerFiltering = (search: string): FilterGroup<Customer> => ({
  operator: 'and',
  values: [
    { property: 'status', operator: 'eq', value: 'active' },
    ...search
      .trim()
      .split(/\s+/)
      .filter(word => word !== '')
      .map(word => ({
        property: 'name' as const,
        operator: 'like' as const,
        value: word,
      })),
  ],
});

/** The one customer a sale already names, read by its id. */
export const chosenCustomerFiltering = (
  customerId: string | undefined,
): FilterGroup<Customer> => ({
  operator: 'and',
  values: [{ property: 'id', operator: 'eq', value: customerId ?? '' }],
});

/** How many suggestions the till offers beside the line last added. */
export const TILL_SUGGESTIONS = 3;

/** The most products the fit rule weighs for one line. */
export const COMPATIBLE_PAGE = 24;

/**
 * The vendor's published products made for one of `phones`, outside
 * `categoryId`: the fit rule's candidates at the till, as the storefront asks
 * for them (ADR 0087 §6).
 */
export const compatibleFiltering = (
  vendorId: string | undefined,
  phones: readonly string[],
  categoryId: string | undefined,
): FilterGroup<PublishedOffering> => ({
  operator: 'and',
  values: [
    ...(vendorId === undefined
      ? []
      : [
          {
            property: 'vendorId' as const,
            operator: 'eq' as const,
            value: vendorId,
          },
        ]),
    {
      property: 'fitsDeviceModelIds' as const,
      operator: 'in' as const,
      values: [...phones],
    },
    ...(categoryId === undefined
      ? []
      : [
          {
            property: 'categoryId' as const,
            operator: 'ne' as const,
            value: categoryId,
          },
        ]),
  ],
});

/**
 * What the read of the sale's own lines asks for: the vendor's offerings
 * among the ids on the sale.
 */
export const linesFiltering = (
  vendorId: string | undefined,
  offeringIds: readonly string[],
): FilterGroup<PublishedOffering> => ({
  operator: 'and',
  values: [
    ...(vendorId === undefined
      ? []
      : [
          {
            property: 'vendorId' as const,
            operator: 'eq' as const,
            value: vendorId,
          },
        ]),
    {
      property: 'offeringId' as const,
      operator: 'in' as const,
      values: [...offeringIds],
    },
  ],
});

/**
 * What Enter on the search picks — what a scanner typing a code and Enter
 * means. The offering whose SKU is exactly what was typed, first: `TAC-8`
 * also finds `TAC-80` by its words, but a label names one product. Failing
 * that, the one product the words found. Several or none pick nothing, and
 * the list stays for the vendor to choose from.
 */
export const scanPick = <
  T extends { readonly offeringId: string; readonly sku?: string },
>(
  items: readonly T[],
  search: string,
): T | undefined => {
  const found = uniqueOfferings(items);
  const code = search.trim();
  return (
    found.find(item => item.sku !== undefined && item.sku === code) ??
    (found.length === 1 ? found[0] : undefined)
  );
};

/**
 * The lines with one more of an offering: added to its line when the sale
 * already holds it, a new line otherwise — so the till never sends one
 * offering on two lines, which the checkout refuses (ADR 0086 §4).
 */
export const withLine = <
  TLine extends { readonly offeringId: string; readonly quantity: number },
>(
  lines: readonly TLine[],
  line: TLine,
): TLine[] =>
  lines.some(one => one.offeringId === line.offeringId)
    ? lines.map(one =>
        one.offeringId === line.offeringId
          ? { ...one, quantity: one.quantity + line.quantity }
          : one,
      )
    : [...lines, line];

/**
 * The offerings the till can pick from, one per id. The projection can answer
 * the same offering twice, and a select listing it twice reads as two products.
 */
export const uniqueOfferings = <T extends { readonly offeringId: string }>(
  items: readonly T[],
): T[] =>
  Array.from(
    new Map(items.map(item => [item.offeringId, item] as const)).values(),
  );

/**
 * What the total is denominated in.
 *
 * One currency per sale, taken from the first line: the projection prices each
 * offering in its own, and a basket mixing two would need a rate nobody has
 * agreed on. Empty is the honest answer for an empty till rather than a
 * currency nobody chose.
 */
export const currencyOf = (lines: readonly Line[]): string =>
  lines.length === 0 ? '' : (lines[0] as Line).currency;

export interface CounterSaleWizardProps {
  /** The step a workspace tab was addressed at (`wizard:counter-sale:lines`). */
  step?: string;
  /** A host may take over what finishing means; a route returns to the list. */
  onFinished?: () => void;
  /**
   * The order a completed sale wrote, read by its checkout's id. The order is
   * another slice's record, so the host composes the read (ADR 0077); without
   * one the done state says the sale was recorded and no more.
   */
  readSoldOrder?: (groupId: string) => Promise<SoldOrder | undefined>;
  /** Where an order is opened, from the host that mounts the order screens. */
  orderHref?: (orderId: string) => string;
}

/**
 * The till.
 *
 * ⚠️ **It posts to sales-service, and holds no secret of its own.** The
 * storefront's checkout action presents the coordinator's crossing token because
 * it has no session to check; this screen has one, and a browser cannot verify
 * a session — so the decision is made where verification exists, and this only
 * carries the cookie
 * ([ADR 0056](../../../../../docs/adr/0056-the-counter-sale-is-the-checkout-saga.md)).
 *
 * ⚠️ **The price on a line is display only.** The route re-prices every line
 * from the published projection and refuses any whose vendor is not the caller's
 * organization, so what this sends is an offering id and a quantity. A total
 * computed here that disagreed with the charge would be a bug in this file
 * alone, never a mischarge.
 */
export function CounterSaleWizard({
  step,
  onFinished,
  readSoldOrder,
  orderHref,
}: CounterSaleWizardProps = {}) {
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const adapters = useSalesAdapters();
  const draft = useWizardDraft(`wizard:${COUNTER_SALE_SURFACE.key}`);
  // An unopened till has no stored state, and every read below wants one. The
  // fallback is the entry step rather than `undefined` for the reason every
  // draft read in this repo has one: a form handed `undefined` flips its inputs
  // from controlled to uncontrolled mid-render.
  const state = draft.state ?? emptyWizardState(ENTRY_STEP);

  // The writer comes first and is handed to `useWizard`'s sibling hooks
  // directly: the push has to land in the same commit as the move, or the
  // follower sees the address and the active step disagree and reads it as a
  // Back.
  const writeStep = useWizardStepUrl();
  const [activeStep, setActiveStep] = useState<string>(
    draft.state?.activeStep ?? ENTRY_STEP,
  );
  const goTo = useCallback(
    (stepId: string) => {
      setActiveStep(stepId);
      writeStep(stepId);
    },
    [writeStep],
  );
  useFollowWizardStepUrl({ activeStep, entryStep: ENTRY_STEP, goTo });

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || step === undefined) return;
    opened.current = true;
    goTo(step);
  }, [step, goTo]);

  const channels = useDataLoading<SalesChannel, EntityRepositoryTag>({
    uc: loadUCFactory<SalesChannel>(),
    ctx: adapters.salesChannelRest,
    initialPageSize: 50,
    queryKey: ['sales-channel', 'counter-sale'],
  });

  const vendorId = useSalesVendor();
  const [search, setSearch] = useState('');
  const offerings = useDataLoading<PublishedOffering, EntityRepositoryTag>({
    uc: loadUCFactory<PublishedOffering>(),
    ctx: adapters.publishedOfferingRest,
    initialPageSize: 50,
    baseFiltering: tillFiltering(vendorId, search),
    queryKey: ['published-offering', 'counter-sale', vendorId, search],
  });

  // A retired channel takes no sale, and the route refuses one, so offering it
  // here would be offering a dead end.
  // A till sells through the vendor's own channels: the storefront's sales are
  // its buyers' checkouts, and sales-service refuses one rung up through it.
  const activeChannels = channels.items.filter(
    channel => channel.status === 'active' && channel.type !== 'storefront',
  );
  const scope = useSalesScope();
  const preferenceKey = lastChannelKey(scope);
  const lastChannel = useUiPreference<string>(
    preferenceKey ?? 'sales.counter-sale.last-channel',
    '',
  );

  const [channelId] = readStepIds(state, 'channel');
  const lines = readLines(
    (readStepDraft(state, 'lines')['lines'] ?? []) as readonly EntityRowDraft[],
  );
  const payment = readStepDraft(state, 'payment') as Partial<
    Record<
      'paymentMethod' | 'taxIdType' | 'taxId' | 'taxName' | 'customerId',
      string
    >
  >;
  // The vendor's own customers, for prices and a sale on account (ADR 0088).
  // An id in the draft, the record beside it (ADR 0032): a customer retired
  // or gone since is simply not found, and the sale is a walk-in's again.
  // Searched on the server, active ones only, so a vendor with hundreds of
  // customers finds any of them; the one already chosen is read by its id
  // beside the search, so typing the next name never drops it.
  const [customerSearch, setCustomerSearch] = useState('');
  const customers = useDataLoading<Customer, EntityRepositoryTag>({
    uc: loadUCFactory<Customer>(),
    ctx: adapters.customerRest,
    initialPageSize: CUSTOMER_CHOICES,
    baseFiltering: customerFiltering(customerSearch),
    queryKey: ['customer', 'counter-sale', customerSearch],
  });
  const chosen = useDataLoading<Customer, EntityRepositoryTag>({
    uc: loadUCFactory<Customer>(),
    ctx: adapters.customerRest,
    initialPageSize: 1,
    enabled: payment.customerId !== undefined && payment.customerId !== '',
    baseFiltering: chosenCustomerFiltering(payment.customerId),
    queryKey: ['customer', 'counter-sale', 'chosen', payment.customerId],
  });
  const customer = chosen.items.find(
    candidate =>
      String(candidate.id) === payment.customerId &&
      candidate.status === 'active',
  );
  const customerChoices = [
    ...(customer === undefined ? [] : [customer]),
    ...customers.items.filter(
      candidate => String(candidate.id) !== String(customer?.id),
    ),
  ];
  const customerId = customer === undefined ? undefined : String(customer.id);
  const prices = customer?.prices;
  // On account needs a customer; with none, the tender falls back to cash
  // rather than offering a sale the service refuses.
  const tenders = COUNTER_TENDERS.filter(
    tender => tender !== 'account' || customer !== undefined,
  );
  const paymentMethod = tenders.includes(
    (payment.paymentMethod ?? 'cash') as (typeof tenders)[number],
  )
    ? (payment.paymentMethod ?? 'cash')
    : 'cash';
  // What the customer may still buy on account, read when the tender is
  // chosen; kept with the customer it was read for, so a switch shows nothing
  // stale. A hint: the charge decides (ADR 0088 §4).
  // Read again after every sale this till sends, which may have moved it.
  const [credit, setCredit] = useState<
    | {
        readonly customerId: string;
        readonly available: number;
        readonly currency: string;
      }
    | undefined
  >();
  const [creditEpoch, setCreditEpoch] = useState(0);
  const onAccount = paymentMethod === 'account';
  useEffect(() => {
    if (customerId === undefined || !onAccount) return;
    let live = true;
    void adapters.statementOf(customerId).then(statement => {
      if (live && statement !== undefined && statement.currency !== '')
        setCredit({
          customerId,
          available: statement.available,
          currency: statement.currency,
        });
    });
    return () => {
      live = false;
    };
  }, [adapters, customerId, onAccount, creditEpoch]);
  const available =
    onAccount && credit?.customerId === customerId ? credit : undefined;
  const taxIdType = payment.taxIdType ?? 'cf';
  const taxId = payment.taxId ?? '';
  const taxName = payment.taxName ?? '';
  const identified = taxIdType !== 'cf';

  // The offerings already on the sale, read by id beside the search, so a
  // line keeps its live terms whatever is typed next: the search list holds
  // only what matches it, and a line priced from it would preview nothing the
  // moment the cashier looks for the next product.
  const lineIds = Array.from(
    new Set(lines.map(line => line.offeringId)),
  ).sort();
  const onSale = useDataLoading<PublishedOffering, EntityRepositoryTag>({
    uc: loadUCFactory<PublishedOffering>(),
    ctx: adapters.publishedOfferingRest,
    initialPageSize: Math.max(lineIds.length, 1),
    enabled: lineIds.length > 0,
    baseFiltering: linesFiltering(vendorId, lineIds),
    queryKey: [
      'published-offering',
      'counter-sale',
      'lines',
      vendorId,
      lineIds,
    ],
  });
  const known = uniqueOfferings([...offerings.items, ...onSale.items]);

  // What goes with the line last added (ADR 0087): the vendor's own
  // suggestions, then what orders taught, nothing already on the sale. A
  // learned answer is kept with the offering it was asked for, so a slow one
  // never lands beside the next line.
  const lastId = lines.at(-1)?.offeringId;
  const lastOffering = known.find(one => one.offeringId === lastId);
  const [learned, setLearned] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  useEffect(() => {
    if (lastId === undefined) return;
    void adapters
      .companionsOf(lastId)
      .then(ids => setLearned(current => ({ ...current, [lastId]: ids })));
  }, [adapters, lastId]);
  // The fit rule's candidates, as the storefront reads them: the vendor's
  // other products made for a phone this one is, in another category.
  const phones = (lastOffering?.fitsDeviceModelIds ?? []).filter(
    id => id !== UNIVERSAL_DEVICE_MODEL,
  );
  const compatibleRead = useDataLoading<PublishedOffering, EntityRepositoryTag>(
    {
      uc: loadUCFactory<PublishedOffering>(),
      ctx: adapters.publishedOfferingRest,
      initialPageSize: COMPATIBLE_PAGE,
      enabled: phones.length > 0,
      baseFiltering: compatibleFiltering(
        vendorId,
        phones,
        lastOffering?.categoryId,
      ),
      queryKey: ['published-offering', 'counter-sale', 'compatible', lastId],
    },
  );
  const suggestedIds =
    lastOffering === undefined
      ? []
      : boughtTogether({
          offering: lastOffering,
          learned: learned[lastOffering.offeringId] ?? [],
          candidates: compatibleRead.items,
          exclude: lineIds,
          size: COMPANIONS_LIMIT,
        });
  const suggestedRead = useDataLoading<PublishedOffering, EntityRepositoryTag>({
    uc: loadUCFactory<PublishedOffering>(),
    ctx: adapters.publishedOfferingRest,
    initialPageSize: COMPANIONS_LIMIT,
    enabled: suggestedIds.length > 0,
    baseFiltering: linesFiltering(vendorId, suggestedIds),
    queryKey: [
      'published-offering',
      'counter-sale',
      'suggested',
      vendorId,
      suggestedIds,
    ],
  });
  // A learned id's variant group is known only once it is read: a sibling of
  // the line is the picker's to offer, never a suggestion (ADR 0087 §6).
  const suggested = suggestedIds
    .flatMap(id => suggestedRead.items.filter(one => one.offeringId === id))
    .filter(
      one =>
        lastOffering?.variantGroup === undefined ||
        one.variantGroup !== lastOffering.variantGroup,
    )
    .slice(0, TILL_SUGGESTIONS);

  // The offering picked, held itself rather than by id: a scan clears the
  // search, and the list it was picked from goes with it.
  const [picked, setPicked] = useState<PublishedOffering | undefined>(
    undefined,
  );
  // In the picked offering's scale; `NaN` while the field holds no number.
  const [pendingQuantity, setPendingQuantity] = useState(Number.NaN);
  // Decided against the published terms as typed, and refused rather than
  // rounded (ADR 0082 §3); sales-service checks again, and its answer stands.
  const pendingRefusal =
    picked === undefined
      ? undefined
      : saleLineRefusal(picked.offeringId, pendingQuantity, picked, {
          amount: tieredPrice(picked, pendingQuantity).amount,
          pricePer: picked.pricePer,
        });
  const pick = (offering: PublishedOffering | undefined) => {
    setPicked(offering);
    setPendingQuantity(offering?.quantityMinimum ?? Number.NaN);
  };
  const quantityText = (line: Line) =>
    quantityTextOf(line, known, locale, translateKey);
  // What the select lists: the search's matches, and the one picked even once
  // the search no longer matches it, so the field never reads as empty.
  const choices = uniqueOfferings(
    picked === undefined ? offerings.items : [...offerings.items, picked],
  );

  // A scanner types its code and Enter faster than the list can answer the
  // code, so the list may still be the previous search's: a scan waits for
  // the list of what was typed, picks from it, and clears the field for the
  // next code.
  const [pendingScan, setPendingScan] = useState<string | undefined>(undefined);
  // What the last scan found. A piece goes straight on the sale — three scans,
  // three lines — and anything measured is picked with its quantity focused.
  // Each scan is its own object, so scanning one piece twice is two scans.
  const [scanned, setScanned] = useState<
    { readonly offering: PublishedOffering; readonly adds: boolean } | undefined
  >(undefined);
  // Settled during render, as React adjusts state from what it just read:
  // once, when the list stops loading.
  if (pendingScan !== undefined && !offerings.isLoading) {
    setPendingScan(undefined);
    const found =
      pendingScan === search ? scanPick(offerings.items, search) : undefined;
    if (found !== undefined) {
      const adds =
        scanAddsOne(found) &&
        saleLineRefusal(found.offeringId, 1, found, {
          amount: tieredPrice(found, 1).amount,
          pricePer: found.pricePer,
        }) === undefined;
      if (!adds) pick(found);
      setScanned({ offering: found, adds });
      setSearch('');
    }
  }
  const [receiptId, setReceiptId] = useState<string | undefined>(undefined);
  const [sold, setSold] = useState<SoldOrder | undefined>(undefined);
  const [charging, setCharging] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // The checkout the till started and is waiting on: the sale is written when
  // it completes, never when the service answers (ADR 0073).
  const [pendingFlow, setPendingFlow] = useState<string | undefined>(undefined);
  const flows = usePendingFlowStore();

  useEffect(() => {
    if (pendingFlow === undefined || flows === undefined) return undefined;
    flows.add({ flowId: pendingFlow });
    return flows.onSettled(pendingFlow, outcome => {
      setPendingFlow(undefined);
      setCharging(false);
      if (outcome.kind === 'confirmed') {
        // The draft is cleared only once the sale is written: a till emptied
        // before the flow completed loses a basket the seller would retry.
        draft.clear();
        setReceiptId(pendingFlow);
        void readSoldOrder?.(pendingFlow).then(setSold);
        return;
      }
      setFailure(outcome.failure?.code ?? 'unexpected');
    });
  }, [pendingFlow, flows, draft, readSoldOrder]);

  const save = draft.save;
  const setChannel = useCallback(
    (id: string) =>
      save({
        ...state,
        steps: {
          ...state.steps,
          channel: { kind: 'selection', ids: id === '' ? [] : [id] },
        },
      }),
    [save, state],
  );

  // The question a till asks on every sale is answered for the vendor when the
  // answer cannot vary: with one active channel the step is filled and the till
  // opens on the lines; with several, the one last sold through is preselected.
  // Once per mount, and only while nothing was chosen, so Back to the channel
  // step shows the answer instead of skipping again. The step stays in the
  // graph either way, and the summary names the channel before money is taken
  // (ADR 0045).
  const chose = useRef(false);
  useEffect(() => {
    // The memory is read before anything is chosen, or a fast channel list
    // would preselect the first one over the channel the vendor last used.
    const waiting = channels.isLoading || !lastChannel.isReady;
    if (chose.current || waiting || channelId !== undefined) return;
    if (activeStep !== ENTRY_STEP || step !== undefined) return;
    if (activeChannels.length === 1) {
      chose.current = true;
      setChannel(String((activeChannels[0] as SalesChannel).id));
      // Moved through the address rather than `goTo`: the follower above turns
      // the push into the move, so browser-Back from the lines lands on the
      // channel step exactly as a manual Continuar would have left it.
      writeStep('lines');
      return;
    }
    if (activeChannels.length === 0) return;
    chose.current = true;
    // The last channel sold through. Failing that, a row of buttons takes its
    // first — it always shows one as chosen, so the one it shows has to be the
    // one the sale would use — while a select can honestly show none.
    const preselected =
      activeChannels.find(
        channel => String(channel.id) === lastChannel.value,
      ) ??
      (activeChannels.length <= SEGMENTED_CHANNEL_LIMIT
        ? activeChannels[0]
        : undefined);
    if (preselected !== undefined) setChannel(String(preselected.id));
  }, [
    activeChannels,
    activeStep,
    channelId,
    channels.isLoading,
    lastChannel.isReady,
    lastChannel.value,
    setChannel,
    step,
    writeStep,
  ]);

  const setLines = (next: readonly Line[]) =>
    save({
      ...state,
      steps: {
        ...state.steps,
        lines: { kind: 'form', values: { lines: writeLines(next) } },
      },
    });

  const setPayment = (patch: Partial<typeof payment>) =>
    save({
      ...state,
      steps: {
        ...state.steps,
        payment: {
          kind: 'form',
          values: {
            paymentMethod,
            taxIdType,
            taxId,
            taxName,
            ...(customerId === undefined ? {} : { customerId }),
            ...patch,
          },
        },
      },
    });

  const addLine = () => {
    // Nothing picked, or a quantity the offering does not sell: the field
    // already says why, and nothing is added.
    if (picked === undefined || pendingRefusal !== undefined) return;
    const offering = picked;
    const quantity = pendingQuantity;
    setLines(
      withLine(lines, {
        key: newRowKey(),
        offeringId: offering.offeringId,
        name: offering.name,
        amount: offering.amount,
        currency: offering.currency,
        quantity,
      }),
    );
    setPicked(undefined);
    setPendingQuantity(Number.NaN);
  };

  // A scan's line is written once it is committed: the draft is the
  // workspace's state, which a render must not write.
  const handledScan = useRef<typeof scanned>(undefined);
  useEffect(() => {
    if (scanned === undefined || handledScan.current === scanned) return;
    handledScan.current = scanned;
    const { offering, adds } = scanned;
    if (!adds) {
      document.getElementById('counter-sale-quantity')?.focus();
      return;
    }
    const next = withLine(lines, {
      key: newRowKey(),
      offeringId: offering.offeringId,
      name: offering.name,
      amount: offering.amount,
      currency: offering.currency,
      quantity: 1,
    });
    save({
      ...state,
      steps: {
        ...state.steps,
        lines: { kind: 'form', values: { lines: writeLines(next) } },
      },
    });
  }, [scanned, lines, save, state]);

  // One key per sale, kept across a charge that never reached the service so
  // that pressing Finalizar again starts the same checkout rather than a second
  // one; dropped once the service has answered, because that sale is decided.
  const saleKey = useRef<string | undefined>(undefined);

  const charge = async () => {
    setCharging(true);
    setFailure(undefined);
    saleKey.current ??= globalThis.crypto.randomUUID();
    const response = await fetch(
      `/api/sales/sales-channel/${encodeURIComponent(String(channelId))}/sell`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `"${saleKey.current}"`,
        },
        body: JSON.stringify({
          paymentMethod,
          ...(customerId === undefined ? {} : { customerId }),
          // A named customer is documented to their own NIT unless the
          // cashier typed another (ADR 0088 §2): the till sends none then.
          ...(identified
            ? { buyerTax: { idType: taxIdType, taxId, name: taxName } }
            : customer === undefined
              ? { buyerTax: { idType: 'cf' } }
              : {}),
          lines: lines.map(line => ({
            offeringId: line.offeringId,
            quantity: line.quantity,
          })),
        }),
      },
    ).catch(() => undefined);
    if (response !== undefined) saleKey.current = undefined;

    const body = (await response?.json().catch(() => undefined)) as
      { code?: string; data?: { flowId?: string } } | undefined;
    // Accepted: the checkout is running, and the till waits on its outcome
    // with the button still busy.
    if (response?.status === 202 && typeof body?.data?.flowId === 'string') {
      setPendingFlow(body.data.flowId);
      setCreditEpoch(epoch => epoch + 1);
      if (preferenceKey !== undefined) lastChannel.setValue(String(channelId));
      return;
    }
    setCharging(false);
    setFailure(body?.code ?? 'unexpected');
  };

  const canAdvance =
    activeStep === 'channel'
      ? channelId !== undefined
      : activeStep === 'lines'
        ? lines.length > 0
        : activeStep === 'payment'
          ? !identified || (taxId.trim() !== '' && taxName.trim() !== '')
          : true;

  if (receiptId !== undefined) {
    return (
      <Card>
        <Stack>
          <Text>{translateKey('r10c:sales.counterSale.sold')}</Text>
          <Text>{translateKey('r10c:sales.counterSale.soldDetail')}</Text>
          {sold !== undefined && (
            <Cluster>
              <Text data-testid="counter-sale-order-number">
                {translateKey('r10c:sales.counterSale.orderNumber', {
                  number: sold.number,
                })}
              </Text>
              <Text>
                {translateKey('r10c:sales.counterSale.total')}:{' '}
                <Money
                  amount={sold.totalAmount}
                  currency={sold.currency}
                  unit="minor"
                  locale={locale}
                />
              </Text>
              {orderHref !== undefined && (
                <LocaleLink href={orderHref(sold.id)}>
                  {translateKey('r10c:sales.counterSale.openOrder')}
                </LocaleLink>
              )}
            </Cluster>
          )}
          <Button
            onClick={() => {
              setReceiptId(undefined);
              setSold(undefined);
              goTo(ENTRY_STEP);
              onFinished?.();
            }}
          >
            {translateKey('r10c:sales.counterSale.newSale')}
          </Button>
        </Stack>
      </Card>
    );
  }

  const stepIndex = COUNTER_SALE_WIZARD.steps.findIndex(
    candidate => candidate.id === activeStep,
  );

  /**
   * Move by one step, clamped to the graph.
   *
   * Clamped rather than guarded: `onNext` is only rendered on a step that has a
   * next one and `onPrevious` only past the entry, so a guard here would be a
   * branch nothing can take — and an unreachable branch reads as a case somebody
   * forgot to handle.
   */
  const stepBy = (offset: number) => {
    const index = Math.min(
      Math.max(stepIndex + offset, 0),
      COUNTER_SALE_WIZARD.steps.length - 1,
    );
    goTo((COUNTER_SALE_WIZARD.steps[index] as { id: string }).id);
  };

  return (
    <Wizard
      steps={COUNTER_SALE_WIZARD.steps.map((candidate, index) => ({
        id: candidate.id,
        label: translateKey(candidate.labelKey),
        status:
          index < stepIndex
            ? 'complete'
            : index === stepIndex
              ? 'active'
              : 'pending',
      }))}
      activeStep={activeStep}
      title={translateKey('r10c:sales.counterSale.title')}
      canFinish={activeStep === 'summary'}
      canAdvance={canAdvance}
      isSubmitting={charging}
      onNext={() => stepBy(1)}
      onPrevious={stepIndex > 0 ? () => stepBy(-1) : undefined}
      onFinish={() => {
        void charge();
      }}
    >
      {activeStep === 'channel' && (
        <Stack>
          <Text>{translateKey('r10c:sales.counterSale.channelHint')}</Text>
          {activeChannels.length > 0 &&
          activeChannels.length <= SEGMENTED_CHANNEL_LIMIT ? (
            <SegmentedControl
              label={translateKey('r10c:sales.counterSale.steps.channel')}
              options={activeChannels.map(channel => ({
                key: String(channel.id),
                label: channel.name,
              }))}
              value={channelId ?? ''}
              onChange={setChannel}
            />
          ) : (
            <>
              <label htmlFor="counter-sale-channel">
                {translateKey('r10c:sales.counterSale.steps.channel')}
              </label>
              <Select
                id="counter-sale-channel"
                value={channelId ?? ''}
                onChange={event => setChannel(event.target.value)}
                disabled={channels.isLoading}
              >
                <option value="">—</option>
                {activeChannels.map(channel => (
                  <option key={String(channel.id)} value={String(channel.id)}>
                    {channel.name}
                  </option>
                ))}
              </Select>
            </>
          )}
        </Stack>
      )}

      {activeStep === 'lines' && (
        <Stack>
          <Text>{translateKey('r10c:sales.counterSale.linesHint')}</Text>
          <Cluster>
            <label htmlFor="counter-sale-search">
              {translateKey('r10c:sales.counterSale.search')}
            </label>
            <TextInput
              id="counter-sale-search"
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                setPendingScan(search);
              }}
            />
          </Cluster>
          <Cluster>
            <label htmlFor="counter-sale-offering">
              {translateKey('r10c:sales.counterSale.offering')}
            </label>
            <Select
              id="counter-sale-offering"
              value={picked?.offeringId ?? ''}
              onChange={event =>
                pick(
                  choices.find(
                    candidate => candidate.offeringId === event.target.value,
                  ),
                )
              }
              disabled={offerings.isLoading}
            >
              <option value="">—</option>
              {choices.map(offering => (
                <option key={offering.offeringId} value={offering.offeringId}>
                  {offering.name}
                </option>
              ))}
            </Select>
            {picked === undefined ? (
              <QuantityInput
                id="counter-sale-quantity"
                label={translateKey('r10c:sales.counterSale.quantity')}
                value={1}
                min={1}
                disabled
                onChange={setPendingQuantity}
              />
            ) : (
              // In the offering's unit and scale (ADR 0082 §2): 3.5 typed for
              // cable is 3500 here, and a quantity it does not sell is marked,
              // never clamped.
              <QuantityInput
                key={picked.offeringId}
                id="counter-sale-quantity"
                label={translateKey('r10c:sales.counterSale.quantity')}
                value={pendingQuantity}
                scale={saleUnitScale(picked.saleUnit)}
                unit={translateKey(
                  `${SALE_UNIT_SYMBOL_KEY}.${picked.saleUnit}`,
                )}
                min={picked.quantityMinimum}
                step={picked.quantityStep}
                max={quantityMaximum(picked)}
                invalid={pendingRefusal !== undefined}
                {...(pendingRefusal === undefined
                  ? {}
                  : { 'aria-describedby': 'counter-sale-quantity-refused' })}
                onChange={setPendingQuantity}
              />
            )}
            <Button onClick={addLine}>
              {translateKey('r10c:sales.counterSale.addLine')}
            </Button>
          </Cluster>
          {pendingRefusal === undefined ? null : (
            <Alert id="counter-sale-quantity-refused" tone="warning">
              {translateKey(`errors:${pendingRefusal.code}`)}
            </Alert>
          )}
          {lastOffering === undefined || suggested.length === 0 ? null : (
            <Stack data-testid="counter-sale-suggestions">
              <Text>
                {translateKey('r10c:sales.counterSale.suggested', {
                  name: lastOffering.name,
                })}
              </Text>
              <Cluster>
                {suggested.map(offering => (
                  <Button
                    key={offering.offeringId}
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setLines(
                        withLine(lines, {
                          key: newRowKey(),
                          offeringId: offering.offeringId,
                          name: offering.name,
                          amount: offering.amount,
                          currency: offering.currency,
                          quantity: offering.quantityMinimum,
                        }),
                      )
                    }
                  >
                    {translateKey('r10c:sales.counterSale.addSuggested', {
                      name: offering.name,
                    })}
                  </Button>
                ))}
              </Cluster>
            </Stack>
          )}
          <Stack>
            {lines.map(line => (
              <Cluster key={line.key}>
                <Text>
                  {quantityText(line)} × {line.name}
                </Text>
                <Text>
                  <Money
                    amount={previewOf(line, known, prices)}
                    currency={line.currency}
                    unit="minor"
                    locale={locale}
                  />
                </Text>
                <Button
                  variant="ghost"
                  onClick={() =>
                    setLines(lines.filter(other => other.key !== line.key))
                  }
                >
                  {translateKey('r10c:sales.counterSale.removeLineNamed', {
                    name: line.name,
                  })}
                </Button>
              </Cluster>
            ))}
            {lines.length === 0 ? (
              <Text>{translateKey('r10c:sales.counterSale.emptyLines')}</Text>
            ) : (
              <Text data-testid="counter-sale-running-total">
                {translateKey('r10c:sales.counterSale.total')}:{' '}
                <Money
                  amount={totalOf(lines, known, prices)}
                  currency={currencyOf(lines)}
                  unit="minor"
                  locale={locale}
                />
              </Text>
            )}
          </Stack>
        </Stack>
      )}

      {activeStep === 'payment' && (
        <Stack>
          {lines.length > 0 && (
            <Text data-testid="counter-sale-to-collect">
              {translateKey('r10c:sales.counterSale.toCollect')}:{' '}
              <Money
                amount={totalOf(lines, known, prices)}
                currency={currencyOf(lines)}
                unit="minor"
                locale={locale}
              />
            </Text>
          )}
          <label htmlFor="counter-sale-customer-search">
            {translateKey('r10c:sales.counterSale.customerSearch')}
          </label>
          <TextInput
            id="counter-sale-customer-search"
            value={customerSearch}
            autoComplete="off"
            onChange={event => setCustomerSearch(event.target.value)}
          />
          <label htmlFor="counter-sale-customer">
            {translateKey('r10c:sales.counterSale.customer')}
          </label>
          <Select
            id="counter-sale-customer"
            value={customerId ?? ''}
            onChange={event => setPayment({ customerId: event.target.value })}
          >
            <option value="">
              {translateKey('r10c:sales.counterSale.noCustomer')}
            </option>
            {customerChoices.map(candidate => (
              <option key={String(candidate.id)} value={String(candidate.id)}>
                {candidate.name}
              </option>
            ))}
          </Select>
          <label htmlFor="counter-sale-payment-method">
            {translateKey('r10c:sales.counterSale.paymentMethod')}
          </label>
          <Select
            id="counter-sale-payment-method"
            value={paymentMethod}
            onChange={event =>
              setPayment({ paymentMethod: event.target.value })
            }
          >
            {tenders.map(method => (
              <option key={method} value={method}>
                {translateKey(`r10c:sales.counterSale.tender.${method}`)}
              </option>
            ))}
          </Select>
          {paymentMethod === 'account' && available !== undefined ? (
            <Text data-testid="counter-sale-available">
              {translateKey('r10c:sales.counterSale.available')}:{' '}
              <Money
                amount={available.available}
                currency={available.currency}
                unit="minor"
                locale={locale}
              />
            </Text>
          ) : null}
          <label htmlFor="counter-sale-tax-id-type">
            {translateKey('r10c:sales.counterSale.tax.idType')}
          </label>
          <Select
            id="counter-sale-tax-id-type"
            value={taxIdType}
            onChange={event => setPayment({ taxIdType: event.target.value })}
          >
            {TAX_ID_TYPES.map(type => (
              <option key={type} value={type}>
                {translateKey(`r10c:sales.counterSale.tax.idTypes.${type}`)}
              </option>
            ))}
          </Select>
          {identified && (
            <>
              <label htmlFor="counter-sale-tax-id">
                {translateKey('r10c:sales.counterSale.tax.taxId')}
              </label>
              <TextInput
                id="counter-sale-tax-id"
                value={taxId}
                autoComplete="off"
                onChange={event => setPayment({ taxId: event.target.value })}
              />
              <label htmlFor="counter-sale-tax-name">
                {translateKey('r10c:sales.counterSale.tax.name')}
              </label>
              <TextInput
                id="counter-sale-tax-name"
                value={taxName}
                autoComplete="off"
                onChange={event => setPayment({ taxName: event.target.value })}
              />
            </>
          )}
        </Stack>
      )}

      {activeStep === 'summary' && (
        <Stack>
          <Text>
            {translateKey('r10c:sales.counterSale.steps.channel')}:{' '}
            {
              activeChannels.find(channel => String(channel.id) === channelId)
                ?.name
            }
          </Text>
          {lines.map(line => (
            <Text key={line.key}>
              {quantityText(line)} × {line.name} —{' '}
              <Money
                amount={previewOf(line, known, prices)}
                currency={line.currency}
                unit="minor"
                locale={locale}
              />
            </Text>
          ))}
          {customer === undefined ? null : (
            <Text data-testid="counter-sale-summary-customer">
              {translateKey('r10c:sales.counterSale.customer')}: {customer.name}
            </Text>
          )}
          <Text>
            {translateKey('r10c:sales.counterSale.paymentMethod')}:{' '}
            {translateKey(`r10c:sales.counterSale.tender.${paymentMethod}`)}
          </Text>
          <Text>
            {translateKey('r10c:sales.counterSale.tax.billedTo')}:{' '}
            {identified
              ? `${taxId} — ${taxName}`
              : customer !== undefined && customer.taxIdType !== 'cf'
                ? `${customer.taxId ?? ''} — ${customer.name}`
                : translateKey('r10c:sales.counterSale.tax.idTypes.cf')}
          </Text>
          <Text>
            {translateKey('r10c:sales.counterSale.total')}:{' '}
            <Money
              amount={totalOf(lines, known, prices)}
              currency={currencyOf(lines)}
              unit="minor"
              locale={locale}
            />
          </Text>
          {failure !== undefined && (
            <Alert tone="danger">{translateKey(`errors:${failure}`)}</Alert>
          )}
        </Stack>
      )}
    </Wizard>
  );
}
