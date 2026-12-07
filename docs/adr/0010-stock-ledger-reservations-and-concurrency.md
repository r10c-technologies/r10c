# 10. Stock as a movement ledger; purchases reserve rather than decrement

- Status: Accepted
- Date: 2026-08-01
- Area: business
- Read when: touching stock quantities — a quantity is never read-modify-written, and a purchase reserves rather than decrements
- Revised: 2026-08-12 by [ADR 0022](0022-v1-marketplace-module-boundaries.md) —
  trigger fired; the store is named, and the cross-plane call has a mechanism.
- Revised: 2026-09-08 — the ledger half is built (#150): stock-service on
  `:3108` records movements and folds them with `$inc`, so the slice is `active`;
  the member is `offeringId` rather than the `productId` this record wrote, and
  the reservation half is still unbuilt.
- Revised: 2026-09-08 — the conditional atomic write is built (#73):
  `POST /api/reservation` takes a hold behind ADR 0023's crossing. The reaper and
  the checkout that exercises it remain unbuilt.
- Revised: 2026-09-08 — the store is seeded and the concurrency claim is a test
  rather than a measurement (#223). Two things this record could not say while
  the store was empty: **the seed writes the ledger, not the fold**, because a
  total seeded with no movements behind it is the one state the reconciliation
  below can never reproduce; and the seed belongs to **stock-service**, since a
  second slice writing the `stock` store is the one-writer violation
  `@r10c/slices` exists to catch. The race that produced the numbers above is
  now `concurrency.live.spec.ts` — and **live-only on purpose**: the `mock`
  profile's Mongo is single-threaded, so a green race there proves nothing at
  all.
- Revised: 2026-09-08 by [ADR 0052](0052-the-checkout-saga.md) — the claim that
  the existing engine's `rollbackUCFactory` compensates a reservation is false
  and is corrected in place below; the compensation now receives its own step's
  outcome.
- Revised: 2026-09-11 — three false claims corrected in place (#249). Releasing,
  converting and the expiry reaper all shipped (#227) and the checkout that
  exercises them is built (#231), so the "Still unbuilt" list now names only the
  reconciliation pass, which really is unbuilt. The conditional write's snippet
  said `findOneAndUpdate` where the route uses `updateOne`. And the cross-plane
  reserve is dispatched by transaction-service, not by order-management.
- Revised: 2026-11-03 by [ADR 0070](0070-fulfilment-and-cash-on-delivery.md) — a hold converts after the checkout's commit point rather than on payment, a restoration can be a `return`, and every counter move announces `stock-item.changed` at the item's version
- Revised: 2026-11-16 by [ADR 0081](0081-an-order-waits-for-a-payment-the-seller-confirms-and-a-receipt-is-a-file.md) — a hold's expiry may be stated per hold by the coordinator, bounded by stock-service's `maxHoldSeconds`
- Revised: 2026-11-21 by [ADR 0082](0082-an-offering-is-sold-in-a-unit-with-a-step.md) — proposed: a quantity is an integer in its unit's scale, the counters' conditional write also matches the unit, and a presentation reserves on its base offering
- Revised: 2026-11-24 — the MVP-1 audit re-run (#646) found the `LockService` this record pointed at gone from entifix. Even the coarse operations a lock was meant for claim their own record with a conditional write (ADR 0057 §9).
- Revised: 2026-12-06 — the reconciliation job is built, report-only: a sweep every `stock.reconcileIntervalMs` compares each item's `onHand` with the sum of its movements and `reserved` with its live holds, logs a drift the next pass confirms, and gauges it as `stock_counter_drift`. It corrects nothing, because a drift is the evidence of the write that caused it.

## Trigger

~~The first `StockItem` entity, or the first checkout route.~~ **Fired** on
2026-08-12: ADR 0022 landed `StockItem`, `StockMovement` and `Reservation`, so
this record is Accepted.

The _decisions_ are in effect — the ledger shape, the two separate counters, the
conditional atomic write.

**Built on 2026-09-08 (#150):** stock-service owns the store and serves the
ledger. A movement is a signed quantity plus a reason, the two are checked
against each other (`isConsistentMovement`), and the row and the `$inc` commit in
one Mongo transaction — separately written, a crash between them leaves a total
no movement explains, which is exactly what makes a fold unreconcilable. There is
deliberately **no route that writes a `StockItem`**, and no `PUT` or `DELETE` on a
movement.

⚠️ **The fold needs a unique index, which this record did not say.** `$inc`
removes the lost update; it does not make the total _singular_. `updateOne` with
`upsert: true` is atomic per document, so concurrent movements for one offering
each fail to see the other's uncommitted insert and each create a row: measured
on the live lab, 20 simultaneous receipts produced **nine** `StockItem`
documents while the ledger stayed perfectly correct at 20 rows summing to 20.
Nothing was lost and nothing was read-modify-written — what broke was the
_identity_ of the fold, and `availability()` then reads one row of nine.

So `stock-item` carries a unique index on `offeringId`, ensured per tenant
handle because a tenant database appears on first write, **and** the upsert is
retried once on a duplicate key: the loser of the race then finds the winner's
document and takes the update branch. The index alone would turn a silently
split total into a `500` on a request the vendor did nothing wrong in, which is
a different bug rather than a fix.

**Built on 2026-09-08 (#73):** the conditional atomic write below is now the
reservation route. `POST /api/reservation` increments `reserved` only where
`onHand - reserved >= quantity`, in the same Mongo transaction that inserts the
hold; `matchedCount === 0` **is** the out-of-stock answer, so there is no lock
and no read-then-write. Measured on the live lab: 20 simultaneous holds of one
unit against an availability of 10 yielded exactly ten `201`s, ten `409`s, and
`reserved: 10` — no oversell, and no hold row written for a refused request. The
crossing that carries it is ADR 0023's, and the route accepts no session.

**Built on 2026-09-08 (#227, #231):** the rest of a hold's life. `DELETE
/api/reservation/:id` releases one and `POST /api/reservation/:id/conversion`
converts it, both through the single `transitionReservation` whose conditional
`{ id, status: 'held' }` update **is** the claim — `matchedCount === 0` answers
`not-held` rather than erroring, because both verbs are also saga compensations
and delivery is at-least-once. Only the conversion passes a movement reason, so
only the conversion writes the `−quantity` sale movement and decrements
`onHand`. A reaper sweeps every `stock_<organizationId>` database on a 30-second
interval and releases what expired. The checkout that exercises all three is
[ADR 0052](0052-the-checkout-saga.md)'s saga.

**Built on 2026-12-06:** the reconciliation job below — the pass that replays
the ledger and compares it against the `StockItem` fold. It reports and never
corrects: a counter rewritten from the ledger would hide which write drifted
it.

Two things this record could not name when it was written, now settled:

- **The store is `stock`**, tenant plane, per-organization — physically
  `stock_<organizationId>`, a **separate database** from the catalog's
  `tenant_<organizationId>`. Same plane, same partitioning, different store, so
  one-writer-per-store is a property of which handle a request resolves to rather
  than of review. The two must never transact together anyway; a cross-domain
  write goes through the saga.
- **The cross-plane reserve call has a mechanism.** order-management is platform
  plane and a buyer's session carries no organization — the vendor comes from the
  item. That crossing is
  [ADR 0023](0023-service-to-service-tenant-crossing.md): an explicit
  `organizationId` authorized by a service token plus
  `stock-management:reservation:write`, never by the absence of a check.
- Revised: 2026-10-28 by [ADR 0070](0070-fulfilment-and-cash-on-delivery.md) — stock converts after the slip's commit point, and a restoration can be a return

## Context

The scenario that tests the whole architecture: a buyer purchases while the
vendor receives new stock, both touching the same product's availability.

It is tempting to read this as a distributed-transaction problem — order lives in
the platform plane, stock in the tenant plane, therefore two databases, therefore
two-phase commit. It is not. Two distinct concerns are usually conflated here,
and separating them dissolves the problem.

## Decision

### Availability is not a field on a product

A product definition is owned by `product-configuration-management`; stock is a
fact owned by `stock-management`. A quantity on the product record would make two
domains write one document — the coupling the decomposition exists to prevent
([ADR 0008](0008-domain-modules-and-service-topology.md)).

`StockItem { offeringId, onHand, reserved }`, and nothing outside
stock-management writes it.

> The member is `offeringId`. This record wrote `productId`, which named nothing
> in the model that landed: stock is held against the vendor's own
> `ProductOffering`, and it is a plain id rather than a `link` because the target
> lives in another store and a link would invite the storage-layer join the
> one-writer rule forbids.

### A quantity is never read-modify-written

Read `onHand=10`, write `9`, while another writer reads `10` and writes `60`: one
overwrites the other. Note this happens **inside a single process handling two
requests** — service count is irrelevant, so no amount of service topology fixes
it.

Quantities move by atomic in-place operators only:

```
// Mongo                        // Postgres
{ $inc: { onHand: 50 } }        UPDATE stock_item SET on_hand = on_hand + $1 …
```

over an append-only **`StockMovement`** ledger (`+50` receipt, `−1` sale, `+1`
cancellation) with the running total materialized on `StockItem`. Audit and
reconciliation come free, and a future logistics integration is one more movement
type rather than a new module.

### A purchase reserves; the conditional write _is_ the concurrency control

Checkout takes one conditional atomic write:

```js
updateOne({ offeringId, $expr: { $gte: [{ $subtract: ['$onHand', '$reserved'] }, qty] } }, { $inc: { reserved: qty } });
```

Zero documents matched means out of stock, and the buyer is told immediately.
There is no read-then-check window to lose.

⚠️ **`updateOne` and `matchedCount`, not `findOneAndUpdate`.** This snippet said
`findOneAndUpdate` until 2026-09-11, and the shipped route never used it. The
difference is not cosmetic: the route needs the _count_ of documents the filter
matched, and the updated document it would have to read back is not the answer to
"was there stock". Reading one would also be a second thing to get wrong inside
the transaction that inserts the hold.

Then: the reservation carries a TTL; payment confirmed converts it to a `−qty`
sale movement; payment failed or TTL expired releases it. A reaper sweeps
reservations whose holder died mid-flight.

So the vendor's `$inc onHand +50` and the buyer's guarded `$inc reserved +1`
touch different fields, are both atomic, and are order-independent. There is no
race to resolve.

### Do not take a distributed lock per decrement

A distributed lock was meant for **coarse** operations: a catalog publication,
a settlement run, an order spanning several vendors. Even those claim their own
record with a conditional write instead
([ADR 0057](0057-settlement-joins-the-sale-to-its-payment.md) §9), and entifix
no longer ships a lock service at all.

A Redis `SET NX PX` per product serializes every purchase of a popular item
through one key. Throughput becomes one lock round-trip, and contention surfaces
to real buyers as `409`. The conditional update has no such ceiling. This is the
tempting mistake, so it is written down as a prohibition.

### The saga carries the cross-plane part only

The reserve call is **synchronous** — the buyer needs a yes/no now — and the
order holds a **reservation id**, never a quantity. If the order write then
fails, the compensation releases the reservation.

> **Corrected 2026-09-11.** This paragraph opened _"`order-management` (platform)
> calls `stock-management` (tenant) synchronously"_, and the caller moved.
> [ADR 0052](0052-the-checkout-saga.md) made checkout an orchestrated flow, so
> **transaction-service** dispatches the reserve and order-service is a peer
> participant that reserves nothing itself. That is forced rather than tidy:
> order-service holds no crossing token and a buyer's session names no
> organization, so the one process that can name a vendor is the coordinator
> ([ADR 0023](0023-service-to-service-tenant-crossing.md)). Which two planes the
> call spans is unchanged, and it is the only claim this sentence was making.

> **Corrected 2026-09-08.** This paragraph ended _"which is exactly
> `rollbackUCFactory` in the existing engine"_, and that was false from the day
> it was written. `completeTransaction` hardcodes
> `Effect.provideService(OutcomeTag, undefined)`, and a reservation id is minted
> by stock-service **during** `execute` — so a rollback receives the command and
> nothing else, and cannot release a hold it never saw.
> [ADR 0039](0039-multi-step-sagas-are-orchestrated.md) measured this and called
> the parameter _unreachable_;
> [ADR 0052](0052-the-checkout-saga.md) is where the compensation is told what
> its own step did. The sentence around it stands: the compensation is a release,
> and the order holds an id rather than a quantity, which is what makes that
> release possible at all.

A multi-vendor cart is N reservations across N tenants, with N−1 compensations if
one fails. That is a marketplace's normal case, and it is what the saga is for.

### This is forced by payment latency, not by topology

A database transaction cannot be held open across an external payment that takes
seconds to minutes. The reservation model would be required even with orders and
stock in the same database. Worth stating, because it means the plane split costs
nothing here — a natural place to wrongly conclude the architecture is to blame.

## Consequences

- **`onHand` is derived and must be reconcilable.** The ledger is the truth; the
  materialized total is a cache. A reconciliation job that replays movements and
  compares is not optional. **Built (2026-12-06)** — and the seed is the reason
  it matters more than it reads: the seed writes the ledger rather than the fold
  precisely so a total with no movements behind it never exists, and the sweep
  is what checks that property afterwards. It is report-only and confirms a
  drift on two passes running, because its reads are unclaimed and a hold taken
  between them shows for one pass.
- **Reservations need a reaper**, and a crashed service leaves stock held until
  the TTL expires. TTL length is a direct trade between overselling risk and
  temporary under-availability. **Built (#227)** — it sweeps every tenant
  database on a 30-second interval and releases without a movement, since an
  expired hold never became a sale.
- **The storefront may show stock that is gone.** Correct and intended: display
  is a hint, the reservation is the truth
  ([ADR 0009](0009-catalog-authoring-and-publication.md)).
- **Overselling is possible only outside the reservation path** — a manual
  adjustment, or a bug writing an absolute value. The rule against
  read-modify-write is what keeps that surface at zero.
- **Stock reads on the storefront are projections**, never live tenant queries.

## Follow-ups (deliberately out of scope)

- Backorders, pre-orders, and negative-stock policies.
- Multi-location stock and allocation strategy.
- Reservation extension during a slow payment.
