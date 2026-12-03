# 87. A suggestion is authored or learned from orders

- Revised: 2026-12-03 by [ADR 0094](0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md) — the `purchase-affinity` store is widened into `order-signals`, which holds the ratings beside the pairs: one projection of one source per slice.

- Status: Proposed
- Date: 2026-11-29
- Area: business
- Read when: suggesting what to buy together — a learned pair is per vendor

## Context

A phone-accessory shop sells a case and, beside it, the screen protector that
fits the same phone. A hardware store sells an anchor and the screw it takes.
A kit ([ADR 0086](0086-a-kit-sells-several-offerings-at-one-price.md)) prices
such a pair as one product. Most of the time the seller does not want a new
price: they want the second product shown where the first is bought.

The storefront has one strip below a product today, "También te puede
interesar": four offerings of the same category. A case sits beside other
cases, never beside its protector. The till shows nothing at all.

Two sources know what goes together. The seller knows it before anything is
sold. The orders know it afterwards, and know it better for the pairs the
seller never thought of. Neither alone is enough: a new shop has no orders,
and a seller does not keep a list current across a catalog of hundreds.

The marketplace slice owns the storefront's read path and nothing that
records a sale. The order slice owns the orders, in a store no other slice
may read ([ADR 0020](0020-stores-and-slices.md)).

## Decision

### 1. An offering names up to four companions, and only a verb writes them

`ProductOffering.suggestedOfferingIds` lists other offerings of the same
tenant catalog, in the order the vendor wants them shown: at most four, none
twice, never itself. It is server-owned. Only the `set-suggestions` verb
writes it (`POST /api/product-offering/:id/set-suggestions`, permission
`product-configuration-management:product-offering:set-suggestions`), at the
revision it read ([ADR 0079](0079-a-published-specification-is-versioned-and-a-save-names-the-revision-it-read.md) §4).
A save carries it across, and an empty list clears it. Absent is none, never
`[]`.

A refusal answers `suggestionsInvalid` with a closed `problem`: `tooMany`,
`self`, `duplicate` or `missing`. Another vendor's offering is not in the
caller's tenant catalog, so it is `missing`; no separate vendor check exists.

A suggestion is no price and no stock rule. A kit, a variant and a
presentation may each suggest and be suggested.

### 2. Publication copies the companions on sale, and refuses nothing

The snapshot carries `suggestedOfferingIds`
([ADR 0049](0049-the-publication-snapshot-carries-what-the-storefront-renders.md)):
the authored ids still `published` when the offering is published, in order,
absent when none is. A companion taken down since is left out. The offering
still sells and its strip is one card shorter, so neither publication nor
the rebuild walk ([ADR 0050](0050-rebuilding-the-published-catalog-from-tenant-storage.md))
gains a refusal. A companion taken down after its suggester was published
stays named in the projection until the next publication. The storefront
reads companions from the projection, so an absent one is simply not shown.

### 3. A learned pair is a projection of the order store

A new store, `purchase-affinity` (since widened into `order-signals` by ADR 0094): platform plane, single, owned by the
marketplace slice, `truth: projection-of:order`, hosting no domain. Its
records are counts, not entities, as `flow-status` holds no entity either
([ADR 0072](0072-the-realtime-slice-flow-status-and-the-edge.md)).

**Only a paid order counts.** A checkout writes its orders before its pivot,
and a step that fails after that deletes them as a compensation, announcing
nothing. A count taken at `order.placed` would keep every failed checkout
forever. So the store joins an order's lines (`order.placed`) to its payment
(`payment.captured`, one per allocation, or `order.payment-confirmed` for a
payment the seller confirmed) on the order id, as settlement joins a sale to
its payment ([ADR 0057](0057-settlement-joins-the-sale-to-its-payment.md)).
`order.cancelled` takes a counted order back. A cash-on-delivery order counts
when its cash is collected.

Each of the four is a `work` subscription with `dedupe: 'inbox'` and five
attempts. A pair count is an increment, so a redelivery must be claimed, not
just tolerated ([ADR 0068](0068-one-outbox-ordered-per-aggregate.md)); a
capture is claimed per allocation, `<eventId>#<orderId>`.

- **Per vendor.** One order is one vendor's
  ([ADR 0069](0069-a-checkout-group-of-per-vendor-orders.md)), so a pair is
  two offerings of one seller. No suggestion crosses sellers, and no vendor
  learns what a buyer bought from another.
- **The line's offering.** A kit line counts as the kit. Every channel counts,
  so a counter sale teaches the storefront as much as a storefront order does.
- **No buyer data.** The store holds offering ids, a vendor id, an order id
  and counts. The order id exists only to undo one order's contribution.

### 4. Four queues, no order between them, and one record per order

The four arrive on separate queues, in any order. The store keeps one record
per order: `{orderId, state, vendorId?, offeringIds?}`, `state` one of
`placed`, `paid`, `counted` or `cancelled`.

- **Placed:** with no record, write the lines `placed`. Over `paid`, write
  them `counted` and add one to each unordered pair.
- **Paid:** with no record, write `paid` to wait for the lines. Over
  `placed`, mark it `counted` and add one to each pair.
- **Cancelled:** over `counted`, take one from each pair. Over anything else,
  or nothing, it only marks the order `cancelled`.
- Anything arriving over `cancelled` counts nothing, and a message the order
  has already moved past is a duplicate.

Each fold runs in one Mongo transaction with its inbox claim. A count moves
by `$inc` only, never read and written back
([ADR 0010](0010-stock-ledger-reservations-and-concurrency.md)). A pair is
stored in both directions, `{vendorId, offeringId, withOfferingId, count}`,
so "what goes with this one" is one indexed read.

### 5. Served anonymously above a threshold, without counts

`GET /api/purchase-affinity/:offeringId` is public. It answers the ids
ranked by count, at most eight, and only pairs bought together in at least
`marketplace.affinityMinOrders` orders (a configuration row, seeded `2`). A
count never leaves the service. A pair seen once would tell anyone reading
the page what a single buyer bought.

### 6. One merge, in one place

`boughtTogether` in `marketplace-catalog` decides what a strip shows, in this
order:

1. the authored companions;
2. the learned ones;
3. while the strip is short, offerings of the same vendor that fit a phone
   this one fits (not `universal`) and sit in a different category.

It leaves out the offering itself, its variant siblings, a kit's own
components and anything already in the cart, and keeps four. The product
page, the cart and the till all call it, so they cannot disagree about what
"bought together" means.

## Consequences

- A fresh lab learns nothing until orders are placed. There is no replay
  ([ADR 0078](0078-a-new-module-joins-through-complete-events-and-starts-from-a-snapshot.md) §4),
  and a reset starts the store empty. The authored companions and the fit
  rule cover the cold start, which is the state a new customer's shop is in
  anyway.
- The marketplace slice owns a fourth store and consumes its first `order.*`
  and `payment.*` events. Its queues are durable `work` queues, so an order placed while
  marketplace-service is down waits for it. An order placed before its first
  boot declared them is never learned. A learned suggestion is a hint, and
  the order is the record.
- Rejected: **reading the order store from marketplace.** It is the
  storage-layer coupling ADR 0020 forbids.
- Rejected: **counting in the browser.** It would show each buyer their own
  history and nothing else.
- Rejected: **a recommendation engine.** Nothing here ranks across vendors,
  weights by recency or personalises. Those want a volume of orders the MVP
  does not have.
- Rejected: **suggestions as a kit with no price.** A kit holds stock and
  sells as one line. A suggestion is two lines the buyer chooses, at their
  own prices.

## Trigger

**Accepted** when a merchant demo has shown a learned pair the seller did
not author (MVP-8).
