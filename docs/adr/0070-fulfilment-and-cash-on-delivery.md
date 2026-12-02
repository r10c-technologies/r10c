# 70. Fulfilment and cash on delivery, and one composed checkout per channel

- Status: Accepted
- Date: 2026-10-28
- Revised: 2026-11-04 — the delivery flow built (#488): a vendor's `dispatch` starts it, it branches on the courier's report through guards on its waits, a refused card delivery refunds as a retried step after the dispatch pivot rather than through a child flow, a return the window never sees strands the flow, and a parcel is returned only after it was refused
- Revised: 2026-11-04 — the dispatch worklist (#489): a vendor's `dispatch` settles when the flow parks on the courier's report, through `flow.waiting`, rather than when the flow ends
- Revised: 2026-11-13 — a vendor's shipment verbs are offered only from the statuses the transition table allows them, `dispatch`, `record-refusal` and `record-return` confirm first, and `dispatch` also runs over a selection of the worklist, one delivery flow per shipment (#534)
- Revised: 2026-11-16 by [ADR 0081](0081-an-order-waits-for-a-payment-the-seller-confirms-and-a-receipt-is-a-file.md) — a `link` checkout commits like `cod` and then waits for the seller's confirmation; the dials gain the payment window; the courier is a dictionary, and dispatch requires a recorded guide
- Revised: 2026-11-30 by [ADR 0088](0088-a-vendors-customer-a-price-list-and-a-credit-account.md) — a counter sale on account commits at `flow.commit` after a compensatable charge to the customer's account, and records an `account` payment after it
- Revised: 2026-11-17 by [ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) — `fulfilment.open@3` copies the recipient, the destination and the order's number onto the shipment, which is named by that number, and a `shipping-order.*` event carries an explicit pick of non-personal members rather than the shipment (#580)
- Area: business
- Read when: an order ships, is delivered, refused or returned, a buyer pays the courier, or the till sells — fulfilment is its own slice, and every slip has one commit point
- Revised: 2026-11-18 by [ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) — a shipment line keeps the name it was sold under, so a packing list reads as what was sold; `fulfilment.open@4` requires it (#582)
- Revised: 2026-11-20 by [ADR 0081](0081-an-order-waits-for-a-payment-the-seller-confirms-and-a-receipt-is-a-file.md) — the courier is a dictionary and a recorded guide, `dispatch` is refused `guideMissing` without one, and a simulated courier feed answers the delivery wait in the lab (#669)
- Revised: 2026-12-01 by [ADR 0089](0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md) — a return after delivery is built: a `return` flow of its own on a fulfilled order, its refund for the returned share, its goods back with `cause: 'return'`; `payment.refund-after-delivery@2` names its cause (#808)
- Revised: 2026-12-02 by [ADR 0090](0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) — a shipment has a `direction`: a return a courier collects is a `return` shipment, `awaiting-pickup → picked-up → received`, opened as a pickup return's pivot, and the courier feed reports both; and by [ADR 0092](0092-a-measured-line-is-adjusted-before-payment-with-the-buyers-consent.md) a link order's shipment opens from the order as confirmed (`fulfilment.open-confirmed@1`)

## Context

Fulfilment is "not yet" in [BUSINESS-ARCHITECTURE.md](../BUSINESS-ARCHITECTURE.md):
nothing records that an order left a vendor, arrived, or came back. Roughly a
fifth of Guatemalan e-commerce is _contra entrega_, where money reaches a
courier's hand days after the order, and a 900-second stock hold
([ADR 0010](0010-stock-ledger-reservations-and-concurrency.md)) cannot survive
until then. The till and the storefront answer their checkout synchronously
([ADR 0056](0056-the-counter-sale-is-the-checkout-saga.md)).

## Decision

### A domain, a slice and a store

Domain `shipping-order-management` (TMF700), slice `fulfilment`, store
`fulfilment` — tenant plane, `fulfilment_<organizationId>` — on index 10
(`3110`, inspector `9110`). The slice is declared `planned` until its store is
written.

### Every slip has one commit point

A card checkout's commit point is the capture; a cash-on-delivery checkout's is
`flow.commit@1`. Stock conversions run after it in both, so a hold never has to
outlive its expiry waiting for a courier.

### The delivery flow

Dispatch is its pivot, and a vendor's `dispatch` verb starts the flow rather
than moving the shipment itself. After it the flow waits for the courier's
report, then records the collection and closes; or — refused, or no report in
the delivery window — waits for a return, restores the stock and closes. Which
tail runs is decided by the report: each step after the wait is guarded on the
outcomes it was answered with.

The vendor's `dispatch` settles when the flow parks on the courier's report,
not when the flow ends: parking past the pivot announces `flow.waiting`
([ADR 0073](0073-the-optimistic-contract-settles-by-push-and-catches-up-from-flow-status.md)),
so the screen shows the shipment dispatched and the report's verbs free while
the flow still waits days for them.

A refused card delivery refunds as a **retried step after the dispatch**, not
through a child flow. A slip has one point of no return and this one already
passed it, so everything after it rolls forward
([ADR 0054](0054-capture-is-the-pivot-and-the-bus-carries-what-follows.md)) —
which is exactly a refund that has to happen: retried, idempotent on its key,
and refused by the allocation's guard past what was captured. A child flow
would have been a second recipe, a second start route and a step calling the
coordinator itself, all for the same call.

**A vendor is offered only the moves a shipment can make, and asked before
the three it cannot take back** (#534). Each verb declares the statuses it is
legal from — read off the same transition table the store's conditional write
matches, through `availableWhen` ([entifix ADR 0029](https://github.com/r10c-technologies/entifix/blob/v0.20.3/docs/adr/0029-a-verb-declares-the-states-it-is-legal-from.md)) — so
a shipment awaiting dispatch offers Dispatch alone, a dispatched one Record
delivery and Record refusal, and a refused one Record return. The store stays
the authority: a page rendered before a cancellation held the shipment still
shows Dispatch, and the refusal names the legal move. `dispatch`,
`record-refusal` and `record-return` confirm first, in the neutral tone — each
is irreversible and felt outside the record, and none deletes anything —
while `record-delivery`, the commonest report, does not, because a dialog in
front of the happy path trains people to click through it.

`dispatch` also runs over a selection of the worklist, under the same
permission: a vendor with a morning's parcels dispatches them at once. Each
shipment starts its own delivery flow through the same check as a single
dispatch, and each row answers its own outcome — one a cancellation holds is
that row's refusal and never ends the run. A row answered `ok` started its
flow; whether the parcel left is the flow's to say, and arrives by push — so
the run answers `202`, as every cell of a flow-starting verb does, with the
outcomes in its body. A selection past 200 shipments is refused whole, before
any flow starts, as every bulk verb's cap now is
([ADR 0035](0035-entity-actions-selection-and-bulk.md)).

A return that the return window never sees **strands** the flow for a person:
nothing in it can decide whether goods that are nowhere go back on the shelf.
A parcel is returned only after it was refused — one delivered is the flow's
end, and a return after delivery is a flow of its own (ADR 0089). Card orders
ship too, so the old `fulfil` verb is deleted.

### Catalog extensions

`order.open-group`, `order.mark-dispatched`, and `fulfilment.open`, `.hold`,
`.release`, `.withdraw`. Dispatch and cancel are serialized by one conditional
write on the shipping order. Waits are completed by transaction-service
consuming `shipping-order.*`, and every crossing is named one by one.

### Business dials, seeded

| Dial                       | Default                         |
| -------------------------- | ------------------------------- |
| COD limit per vendor order | GTQ 1,500                       |
| delivery window            | 14 days                         |
| return window              | 30 days                         |
| courier                    | dictionary + guide (ADR 0081)   |
| simulated courier feed     | 120 s in the lab, 0 elsewhere   |
| who holds COD cash         | the vendor                      |
| payment method             | chosen by the buyer, per seller |
| COD cancellable            | until dispatch                  |

### One composed checkout per channel

The counter and the storefront are resolutions of one composed checkout. Both
answer `202 { flowId, links }` with a flow capability; the storefront redirects
to an order-status page and settles its cookies on `confirmed`.

## Consequences

- **Revises in place** [ADR 0005](0005-business-domain-decomposition.md) (a new
  domain), [ADR 0010](0010-stock-ledger-reservations-and-concurrency.md)
  (conversion after the commit point, restoration as a return),
  [ADR 0023](0023-service-to-service-tenant-crossing.md) (the fulfilment
  crossings), [ADR 0024](0024-selling-through-a-vendors-own-channel.md) and
  [ADR 0056](0056-the-counter-sale-is-the-checkout-saga.md) (one composed
  checkout per channel, answering `202`).
- Built in wave 4 (#481–#489).
