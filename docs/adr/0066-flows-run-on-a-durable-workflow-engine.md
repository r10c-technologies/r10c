# 66. Flows run on a durable workflow engine, and the saga runner, the tracker and the single-step engine go

- Status: Accepted
- Date: 2026-10-28
- Area: messaging
- Read when: a flow spans slices, has to survive its coordinator dying, or answers `202` — flows run on Effect Workflow over Postgres
- Revised: 2026-10-29 — the tracker and the single-step engine's only use went ahead of wave 4: the specification create is a unit of work (#463)
- Revised: 2026-11-04 — built (#486, #487, #490): checkout and cancellation run on the engine, started by `POST /api/flow/<recipe>` answering `202`; the saga runner, its `saga` store, its resume sweep, `GET /api/saga/:id` and `saga-contracts` are deleted, `FlowStarterTag` lives in `flow-contracts`, and `postFlow` replaced `postSaga`
- Revised: 2026-11-04 — the delivery flow (#488) adopted entifix 0.16.0's grammar: a wait declares its outcomes, a step is guarded on them, a timeout answers an outcome or strands the flow (`flow.stranded`), and a correlated signal finds its wait by the shipment alone
- Revised: 2026-11-15 — a finished flow's journal is purged after `flow.journalRetention` (thirty days, a config row), adopted with entifix 0.22.0; its status row stays (#552)
- Revised: 2026-12-02 — slip grammar 4 (entifix #361, with #363, #365 and #366, adopted at 0.23.26), found by the chaos specs `adjustment-chaos` and `return-request-chaos`: a step before or at the commit point whose call failed for a technical reason is asked again under its key until it answers, and the flow goes on from that answer — an adjustment's claim whose answer was lost when order-service died had stayed `accepted` for ever; an undoing whose participant is away is tried again; and a flow's ending is announced past every step's version, so a stranded return no longer reads `suspended`; a call that never reached its participant no longer counts against its retry budget, so a runner killed mid adjustment no longer finds order-service throttled for a window after it came back; a finished flow's journal is purged only once its workflow has returned; and a participant finishes a keyed write whose caller went away, so the step asked again replays its answer rather than being told `idempotencyKeyInFlight` until the key expired, which had left an order `proposed` when a runner was killed mid claim
- Revised: 2026-12-03 — slip grammar 5 (entifix's sheet-import batch, #824), found by the returns spec and proven by `pivot-unreachable`: a step no call of which reached its participant — a breaker open, a bulkhead full, a connection refused before a byte was written — is not in doubt, so every step before it is compensated and the flow ends `compensated`; a return whose refund could not reach payment-service had ended `failed` with its claim still held, so the goods could never be returned again. A checkout, a cancellation and a pickup return whose pivot participant is down each end `compensated` with nothing left behind; and `flow.failed` now says when a flow was compensated, so the flow-status projection a browser and the live pass read shows `compensated` too — it had read every refused flow `failed`, and the storefront's `compensated` branch had never fired

## Context

Checkout and cancellation run on entifix's own saga runner: `defineSaga`
definitions in `packages/shells/effect/transaction/src/sagas/`, an HTTP
dispatcher, a `saga` store whose instance is the durable record
([ADR 0055](0055-a-coordinator-resumes-from-its-own-record.md)), and a resume
sweep that picks up a flow whose coordinator died. Single-step writes run on a
second engine — the transaction tracker, a Redis lock and sequence, and
`TransactionRecord` read back through `GET /api/transaction/:id`
([ADR 0028](0028-the-transaction-id-is-the-clients-and-its-event-ships-with-the-write.md)).

Two engines, each with its own durability story, and neither has the three
things the commerce model needs: a durable **wait** (a cash-on-delivery order
waits days for a courier), a **child flow** (a refused delivery refunds through
a flow of its own) and a **join** across vendor segments. Nothing isolates a
failing participant either: the runner retries after the pivot in a loop.

[entifix ADR 0016](https://github.com/r10c-technologies/entifix/blob/v0.11.0/docs/adr/0016-a-flow-engine-port-and-a-durable-workflow-adapter.md)
gives a `FlowEngineTag` port and a durable adapter over `effect/workflow`;
[ADR 0065](0065-use-case-resolution-and-the-routing-slip.md) gives the pinned
slip it interprets.

## Decision

### One engine: Effect Workflow on Postgres, from day one

Flows run on `ClusterWorkflowEngine` with SQL runner and message storage on
Postgres, interpreting the pinned slip through one generic interpreter. The
commit point is a property of the slip (a pivot, or `flow.commit@1`), so
"compensate before it, suspend after it" is by construction rather than by
review. Waits, child flows and joins are the engine's. Every `slipVersion` has
a recorded journal that replays to the same command sequence, and the chaos
suite gates every `effect` bump.

### The `workflow` store

A new store `workflow` — control plane, owner `transaction`, Postgres. It holds
the engine's journal and an outbox for `flow.*` events, written by an
idempotent `announce` Activity and relayed like any other domain event.

### Runners

A runner's port is its service's port + 31000 + 1000 × replica: `34103` and
`35103` for transaction-service. The lab runs two runner processes, and only
replica 0 binds HTTP. In-cluster replicas are ≥ 2 once service manifests land.

### A start answers `202`, and nothing waits for the flow

Checkout and cancellation move together onto the engine. A start answers
`202 { flowId, links }`; the caller settles by push from `flow.*` events, never
by holding a request open. There is no synchronous await anywhere.

### What is deleted, and nothing is kept beside it

`runSaga`, `defineSaga`, the resume sweep, store `saga`, the tracker and
`TransactionRecord`, the `transaction.*` events,
`GET /api/transaction/:id|events`, `GET /api/saga/:id`, the single-step engine
with its Redis lock and sequence, store `saga-coordination` and
`packages/implementation/saga/mongo`. `saga-contracts` becomes `flow-contracts`
(`FlowStarterTag`), and `postSaga` becomes `postFlow`. A specification's code is
drawn from a Mongo `$inc` counter rather than the Redis sequence.

## Consequences

- One durability story: a flow is its journal, and the record ADR 0055 resumed
  from is gone with the runner.
- A journal is kept only as long as its flow needs it. It holds every start and
  step input, personal data among them, so once a flow has ended — completed,
  failed, stranded, compensated or interrupted — its journal is purged after
  the `transaction-service / flow / journalRetention` row (thirty days); a flow
  still running is never touched, and its status row stays, so an ended flow
  is never restarted. The engine refuses to boot without the row, and the
  transaction shell logs a failed purge pass as an error (ADR 0064).
- The engine is `@stability unstable`; containment in `@entifix/workflow`, the
  chaos suite and journal replay are what make that acceptable.
- **Supersedes** [ADR 0039](0039-multi-step-sagas-are-orchestrated.md),
  [ADR 0052](0052-the-checkout-saga.md) and
  [ADR 0055](0055-a-coordinator-resumes-from-its-own-record.md), and the tracker
  sections of [ADR 0028](0028-the-transaction-id-is-the-clients-and-its-event-ships-with-the-write.md).
- **Revises in place** [ADR 0054](0054-capture-is-the-pivot-and-the-bus-carries-what-follows.md)
  (the pivot is the slip's commit point), [ADR 0058](0058-the-order-after-payment.md)
  §7 (cancellation is a composed slip), [ADR 0021](0021-consolidating-the-fleet-into-five-deployments.md)
  (transaction-service runs two runners), [ADR 0047](0047-authoring-an-offering-and-the-publish-verb.md)
  (a specification create answers `200`) and [ADR 0001](0001-observability-and-tooling.md)
  (breaker metrics and a panel, per [ADR 0067](0067-a-breaker-and-bulkhead-per-participant.md)).
- The build is wave 3 and 4 (#462, #486, #487, #490); until then the saga runner
  keeps running, unchanged.
