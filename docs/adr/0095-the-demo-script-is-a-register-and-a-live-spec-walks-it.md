# 95. The demo script is a register, and a live spec walks it

- Status: Accepted
- Date: 2026-12-04
- Area: platform
- Read when: staging or rehearsing a demo — a moment is staged only through the fleet's flows

## Context

The January demos (#708–#711) show three sample stores to merchants. Six
batches shipped after the last rehearsal (ADRs 0088–0094): customer
accounts and imports, returns and deposits, return requests and pickups,
interest and reminders, adjusted measured lines, buyer sign-in and ratings.
None of them had been walked as a merchant or as a buyer.

A fresh `dev:reset` seeds a catalog, stock, channels and office users. It
leaves no orders, no buyer, no balance and no request. So no moment a demo
shows exists on boot. A presenter would build each one by hand before every
session, and a hand-kept click-path goes stale the first time a screen moves.

## Decision

### 1. One command stages every moment, through flows only

`pnpm run demo:stage` (`apps/fleet-e2e/src/demo/stage.stage.spec.ts`) puts
on the lab what the script starts from. For each sample store it:

- loads the store's customer sheet through the customer import;
- links the demo buyer to the customer she is, by the invitation she was
  mailed;
- leaves a delivered order she may ask to return.

For the hardware store it also leaves an account long overdue (and its
interest), a sale on account, a measured cut waiting for adjustment, another
whose adjustment is proposed and waiting on the buyer, an open return request
and a product rated by three delivered orders.

Each moment is made by the fleet's own routes and flows. Nothing is written
into a store. What a presenter clicks is exactly what a merchant's day leaves
behind, and a moment that cannot be staged fails by name.

**It is idempotent.** Every flow starts under a key named for its moment, and
the engine answers a key it has seen with the flow it first started
([ADR 0066](0066-flows-run-on-a-durable-workflow-engine.md)). Every receipt's
capability comes from a nonce derived from the same name. A second run finds
each moment and changes nothing.

**The overdue balance arrives through the import, not the seed.** The sample
customer sheet gives Constructora Sol an opening balance dated 75 days back.
An opening on an account that has never moved is the only way the ledger
takes one ([ADR 0088](0088-a-vendors-customer-a-price-list-and-a-credit-account.md)
§8), and the receivables sweep then posts the interest by its real path
([ADR 0091](0091-interest-is-a-movement-and-a-reminder-is-a-claim.md)). A seed
that wrote a balance would be a second way to move one.

### 2. A buyer persona, seeded like the office users

Katherine Johnson (`user-7`, `katherine@example.com`) holds the `buyer` role
and no membership. She signs in at the storefront through the identity
provider like any buyer
([ADR 0093](0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md)).
Her name, party and NIT live in one place, `DEMO_BUYER` in
`@r10c/utils-ts-fleet`, which the stage and the sample sheets both read.

### 3. The script is a register beside the capabilities

`DEMO_SCRIPTS` in `tools/capabilities/src/demo-scripts.ts` holds, per
vertical, the ordered steps of the demo. Each step names:

- who clicks it (`buyer` or the store's `admin`);
- the use case it shows;
- the screen it is shown on;
- the staged moment it starts from.

`@r10c/capabilities` refuses a step whose use case is not in the register or
not implemented, whose screen does not show it or is served nowhere, whose
use case is another vertical's, or whose permission the persona's role does
not hold.

A buyer's act on a receipt (asking to return, rating) holds no permission,
so it has no entry in a permission-shaped register
([ADR 0080](0080-a-capability-register-holds-one-thin-entry-per-use-case.md)).
Such a step names only its storefront screen. Only a buyer's storefront step
may cite no use case.

The docs site renders the script per vertical at `/es/demo/<vertical>/`, from
the register, with the sample sheets for download. The sheets are written by
the same layouts the import wizards read, so a downloaded sheet always loads.

### 4. The guides cite every use case a store's screens show

A vertical guide cites every implemented use case with a screen that is that
vertical's. The alternative is an entry in `OUTSIDE_GUIDES` with one of two
reasons, and each reason is checked:

- `operator`: some permission it needs is held by no store role;
- `own-session`: it is shown only on the signed-in person's account page.

So the next use case with a screen cannot ship without a line in each guide
it belongs to.

### 5. A live spec walks the script

`apps/back-office-app-e2e/src/demo.live.spec.ts` and
`apps/marketplace-app-e2e/src/demo.live.spec.ts` walk `DEMO_SCRIPTS` after
`demo:stage`. They key each action by its step, and a scripted step with no
action fails the walk, so a script cannot name a click nobody proved.

**The walk does not click through.** Each action opens the step's screen at
the moment the stage left for it — the order, request, customer or receipt
found by the name the stage gave it — and asserts that the verb or affordance
the presenter clicks is offered. The write behind it is proven by the stage,
which makes it through the same routes. So the walk spends nothing the stage
left, and runs any number of times after one stage.

A buyer's receipt is opened as her browser holds it: the receipt cookie with
the nonce derived from the moment's name. The names live in one place,
`demoKey`, `demoNonce` and `demoDigest` in `@r10c/utils-ts-fleet`, which the
stage and both walks read.

## Consequences

- The demo cannot rot silently between now and January: a renamed screen,
  a withdrawn grant or a moment that no longer stages fails a build or a
  live run.
- A staged receipt's nonce derives from a published name, so anyone who
  reads the script can act on the demo buyer's receipts: cancel, ask for a
  return, rate. That is acceptable only because every environment is a lab
  holding no real buyer (ADR 0083 §6). A moment spent that way is not staged
  again, because its key is taken, so the remedy is a reset and a new stage.
- `demo:stage` is also the seed step of the cloud demo environment (#703).
  It honours `FLEET_TARGET=cluster` like the rest of the live suite.
- Staging takes about twelve minutes on a fresh lab, most of it deliveries
  waiting on the simulated courier. A faster stage would run the verticals
  side by side.
- The stage runs as a Vitest file because its helpers are the live suite's.
  It is excluded from `fleet-e2e`'s own run and has its own target.
