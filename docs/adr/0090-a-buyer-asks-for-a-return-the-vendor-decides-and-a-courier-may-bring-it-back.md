# 90. A buyer asks for a return, the vendor decides, and a courier may bring it back

- Status: Accepted
- Date: 2026-12-02
- Area: business
- Read when: a buyer asks for a return, or goods come back by courier — a request is not a return, and the refund waits for the goods

## Context

[ADR 0089](0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md)
built returns as a vendor's act: the vendor records a return on a fulfilled
order, the flow claims the quantities, refunds the share and puts the goods
back. Its §8 left two things out (Discussion #613):

- a buyer asking for a return from the storefront. The buyer of a delivered
  order has no till to walk up to, so a storefront sale could only be
  returned if the buyer phoned the vendor;
- a courier picking a return up. ADR 0070's reverse leg exists only for a
  parcel refused at the door (`refused → returned`); a delivered parcel coming
  back "is a flow of its own".

The two meet in one case: a storefront buyer asks, the vendor agrees, and a
courier collects. Building the request without the pickup leaves a remote
buyer told "yes" with no way to send the goods; building the pickup without
the request leaves it reachable only by phone.

What already stood and is reused:

- the receipt capability (ADR 0058, ADR 0076 §6): a nonce whose SHA-256 digest
  is on the group, valid until `receiptEndsAt`, which already authorizes a
  buyer's cancellation and receipt read without a session;
- the return flow, its claim, its pivot and its release (ADR 0089);
- the delivery flow's wait on a courier's report and its correlation by
  shipment (ADR 0070), and the simulated courier feed (ADR 0081 §11).

## Decision

### 1. A request is its own record, and it is not a return

A `ReturnRequest` lives in the `order` store beside `ProductReturn`: the order,
the lines and quantities asked for, a reason from a closed set (`damaged`,
`wrong-item`, `not-needed`, `other`) and an optional note. Its status is
`requested → accepted | declined | withdrawn`, each a conditional write on the
status it leaves.

A request claims nothing. The quantities it names are checked against what
is still returnable when it is made, and again when the return flow claims
them, because the vendor may have recorded a return over the counter in
between. A request never holds a quantity, so an abandoned request blocks no
other return.

At most one request per order is open (`requested`), enforced by a unique
partial index: a second answers `returnRequestOpen`.

### 2. The buyer asks with the receipt capability, and no session

`POST /api/product-order/:id/buyer-return-request` and `POST
/api/return-request/:id/buyer-withdrawal` take the receipt nonce in
`x-cancel-nonce`, verified by digest against the order's group inside
`receiptEndsAt`, exactly as `buyer-receipt` is. The order must be returnable
(`fulfilled` or `partially-returned`) and inside `order.returnWindowDays`.

The window and the receipt both end; the earlier wins.

### 3. The vendor decides, and accepting starts the return

`accept` and `decline` are verbs on the request, on
`order-management:return-request:accept|decline`, granted to `user` and
`admin`. Accepting names how the goods come back:

- `counter` — the buyer brings them. The return flow runs as ADR 0089's,
  refunding at once;
- `pickup` — a courier collects them (§4).

Accepting moves the request to `accepted` first, conditionally, and only the
winner starts the flow, keyed `return-request:<requestId>`. Two accepts racing
start one return. If the flow's claim refuses (`returnStale`, `exceeds`), the
request still reads `accepted` with the flow's failure beside it; the vendor
records what actually came back with the plain `return` verb.

The buyer is mailed the decision through order-service's `tech:smtp` cell,
and sees it on the receipt.

### 4. A pickup is a shipment going the other way

`ShippingOrder` gains `direction: 'outbound' | 'return'`. A return shipment
moves `awaiting-pickup → picked-up → received`, or `withdrawn`; the
outbound statuses are unchanged and neither direction may take the other's
moves.

It is opened by a crossing, `POST /api/shipping-order/pickup` on
`shipping-order-management:shipping-order:open-pickup`, with the buyer's
destination copied from the outbound shipment. A vendor records `pickup` and
`receipt` as verbs; the lab's simulated courier reports both after
`fulfilment.courierSimulatorDelaySeconds`. Each move announces
`shipping-order.picked-up` / `shipping-order.received` from the
organization's outbox.

The pickup's destination is redacted by the sweep that redacts a delivery's,
`fulfilment.destinationRetentionDays` after it is received or withdrawn
(ADR 0076 §4). The fulfilment worklist opens on what awaits the vendor in
both directions: parcels to dispatch, and returns to collect or receive.

### 5. The refund waits for the goods

A pickup return's pivot is the courier, not the refund: sending a courier to
the buyer's door is the point after which the return goes ahead. The flow
claims the lines, opens the pickup (`fulfilment.open-pickup`, irreversible),
then waits for `received`, correlated by the pickup shipment, inside
`delivery.awaitPickupTimeout` (fourteen days, a coordinator dial). On
`received` it refunds by the retried twin of the refund,
`payment.refund-after-delivery`, puts the goods back and settles exactly as a
counter return does. A wait cannot sit before a commit point — entifix
refuses a slip that holds uncommitted state for as long as it waits — so a
pickup never received is not compensated but rolled forward: the window's
timeout answers `unanswered`, and the flow withdraws the pickup and releases
the claim (`order.release-return`). A buyer who never hands the parcel over
is never paid. One the courier collected and never delivered cannot be
withdrawn, and strands for a person.

A released return lapses the buyer's accepted request (`lapsed`), so they may
ask again; a counter return whose refund was refused lapses the same way.

The transaction slice's `shipping-order.*` subscription answers the wait, as
it answers the delivery flow's.

### 6. Not in this decision

- A buyer asking for a return of an order bought at the counter: there is no
  storefront receipt.
- Shipping charges for a pickup; the vendor bears it.
- Inspecting returned goods before refunding a different amount: what is
  received is refunded as claimed.

## Consequences

- order-service serves the two buyer routes, a vendor's narrowed read of
  requests, and the `accept` / `decline` verbs; it publishes
  `order.return-requested` and `order.return-request-decided`, which the
  realtime slice pushes to the vendor.
- The back office gains a request worklist under Operaciones and a region on
  the order page; the storefront receipt gains a return form and the
  request's state.
- `shipping-order-management:shipping-order:open-pickup` joins the crossing
  permissions, paired with the existing withdrawal.
- The return flow's start names its `mode` and its `requestId`.

## Trigger

Revisit when a returned item must be inspected before its refund, when a buyer
must pay for a pickup, or when a counter buyer must ask without visiting.
