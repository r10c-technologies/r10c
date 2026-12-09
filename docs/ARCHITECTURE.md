# Architecture

This document is the **technical** architecture: layers, mechanisms, transports.
The **business** architecture — which capabilities exist, what they are called,
which data plane they live in, and how they extend — is
[BUSINESS-ARCHITECTURE.md](./BUSINESS-ARCHITECTURE.md).

**The whole fleet on one page** — the origins a browser names, the edge, the
two Next apps, every service with its slice, the stores each writes and the
engine each store lives on — is the documentation site's **system landscape**
(`/<lang>/landscape/`, `pnpm nx run @r10c/docs-site:dev`). It is drawn at build
time from `ORIGINS` in `tools/edge`, `FLEET` and the slices in `tools/slices`,
and the engine cells under `packages/implementation/`, so it cannot drift from
them (#847).

> **Status (2026-11)** — Layered monorepo in active development. The entity
> framework (entifix), the catalog, authn, authz, party- and access-management
> domains, the commerce slices (stock, order, payment, settlement, sales,
> fulfilment), the Next.js frontends and the Effect-native backends are all in
> place: twelve services, one per slice, over Mongo, Postgres and Redis.
> **config-service** and **transaction-service** run on PostgreSQL;
> **auth-service** also holds sessions in Redis (nothing is cached there); the rest are MongoDB. **Full
> CRUD** runs end-to-end for the marketplace-admin catalog: `load`/`get`/`save`/`delete` over REST on the web and
> Mongo on the backend — and the same use-cases run against Postgres through
> `@entifix/sql`, which is what config-service's own operator CRUD uses —
> with every message framed as an
> [EntifixEnvelope](./ENTIFIX.md#the-envelope-is-the-message). auth-service is
> still on the pre-envelope wire shape for its `UserIdentity`/`EntityIdentifier`
> reads (no client consumes it through the REST adapters), but its sign-in
> flow is real: Zitadel authenticates (authorization code + PKCE), and r10c keeps
> Redis-backed sessions + short-lived **RS256** JWTs (see
> [Auth: sessions + tokens](#auth-sessions--tokens) below), and authorization is
> live as role aspects behind an ABAC-shaped port (see
> [Authorization](#authorization-role-aspects--permissions)).
>
> **Multi-tenancy is live on the tenant plane**: the catalog physically lives in
> its own Mongo database per organization, resolved per request from the session
> (see [Tenancy](#tenancy-resolving-the-organizations-storage)). An organization
> now has **four** tenant databases — `tenant_<id>`, `stock_<id>`, `sales_<id>`
> and `fulfilment_<id>` — because they are four stores with four writing slices
> ([ADR 0020](./adr/0020-stores-and-slices.md)). Copy ships `es`/`en`
> through mandatory i18n, and marketplace-app renders the storefront on the
> server, prerendered per locale. Access tokens are **RS256**, verified against a
> public key ([ADR 0015](./adr/0015-asymmetric-access-tokens-and-the-party-role-claim.md)),
> and **Zitadel now authenticates** — authorization code + PKCE against its hosted
> UI, with r10c holding no credential at all
> ([ADR 0016](./adr/0016-zitadel-authenticates-r10c-authorizes.md)). Catalog
> publication into the platform plane
> ([ADR 0009](./adr/0009-catalog-authoring-and-publication.md)), stock, orders,
> payment, settlement and fulfilment are built; a real rule engine and tenant
> storage on Postgres ([ADR 0013](./adr/0013-tenant-storage-on-postgres.md))
> are still deferred.

## Layering

The repo is layered top-to-bottom and **dependencies only point downward**; the Nx
ESLint rule `@nx/enforce-module-boundaries` fails the build on any upward edge. The
layer diagram and the tag dimensions (`layer` / `scope` / `business` / `tech` /
`shell` / `host`, plus `type` and the framework's own `tier`) that encode the hierarchy are the single source in
[_shared/layering.md](_shared/layering.md); the constraints are detailed in
[DEVELOPING.md → Module boundaries](./DEVELOPING.md#module-boundaries).

The value of the layering is substitutability: a use-case in `business` depends only
on contracts (`@entifix/business`), never on a transport, so the same use-case runs
on the web against a REST adapter and on a backend against a Mongo adapter — the
transport is injected at the composition root.

## The use-case + adapter mechanism

The core idea is **environment-agnostic use-cases**, wired with the
[Effect](https://effect.website) library's dependency injection (`Context.Service` +
`Layer`).

1. **Contract** — `EntityRepository` (in `@entifix/business`) declares
   `get` / `load` / `save` / `delete`, each returning `Effect<T, EntifixError, …>`.
   It is exposed as a `Context.Service` — `EntityRepositoryTag`.

2. **Use-case** — all four are factories (`loadUCFactory<T>()`, `getUCFactory<T>()`,
   `saveUCFactory<T>()`, `deleteUCFactory<T>()`) returning an `Effect.gen` that
   _yields_ the tags it needs — `EntityRepositoryTag` plus a per-call input tag
   (`EntityLoadRequestTag`, `EntityIdTag`, `EntityTag`), and for link-following
   loads `EntityLinkResolverTag`. They import **no framework and no transport** —
   only contracts and Effect. The type parameter is what lets a caller get a
   typed entity back: the input tags carry no entity type of their own.

3. **Adapter** — a concrete `EntityRepository`:
   - `@entifix/rest` — `buildEntityRestAdapter*` over HTTP (the web).
   - `@entifix/mongo` — `makeMongoRepository(db, Ctor)` over MongoDB
     (the backend). Collection/endpoint name = the entity's `key`.

   Both ends of a _read_ share one wire format for filtering and sorting: the
   **RSQL codec** in `@entifix/core` (`?rsql=` + `?sort=`). It lives in `core`
   rather than in either adapter because both sides need it — the REST client
   serializes an `EntityLoadRequest` into it, a service parses one back out and
   validates it against the entity's metadata, and only then does the Mongo
   adapter's `filter-translator` turn it into a query. See
   [ENTIFIX §6](ENTIFIX.md#6-the-rsql-query-protocol).

4. **Composition root** — the only place that knows the environment. It provides
   the tags: the adapter for `EntityRepositoryTag`, the per-call input for
   `EntityLoadRequestTag` / `EntityIdTag`, and a resolver for
   `EntityLinkResolverTag`. On the web this is a Next page; on a backend it is
   the service's `AppLayer` + route handlers.

Because the requirement set lives in the Effect type (`R` channel), a missing
dependency is a **compile error**, not a runtime surprise.

```
        ┌──────────────── use-case (business) ────────────────┐
        │  loadUCFactory<Product>()  yields EntityRepositoryTag │
        └───────────────────────────┬──────────────────────────┘
                    provide the tag  │  at the composition root
        ┌───────────────────────────┴──────────────────────────┐
   web  │  EntityRepositoryTag = buildEntityRestAdapter*(...)    │  → HTTP
backend │  EntityRepositoryTag = makeMongoRepository(db, Ctor)   │  → MongoDB
        └───────────────────────────────────────────────────────┘
```

See [ENTIFIX.md](./ENTIFIX.md) for how the entities and links make this work.

### A load, end to end (product specifications)

The web and the backend run the **same** entifix `loadUCFactory` over the same
entity; only the adapters behind the tags differ.

```
ProductSpecification (business, @entity; brandId / categoryId are plain id members)
  └─ loadUCFactory<ProductSpecification>()  ── loads a page through EntityRepositoryTag
       ├─ web: makeEntityCrud(ProductSpecification) → ProductListClientPage → /catalog/product (back-office-app)
       │        tag ← REST adapter (/api/admin) · columns, labels, formatting ← the entity's accessor metadata
       └─ backend: GET /api/product-specification (marketplace-admin-service)
                tag ← makeMongoRepository(tenant db, ProductSpecification), resolved per request
                then serializeEntityCollection(...) → JSON
```

Foreign-key vs embedded relations are handled transparently by the shared
(de)serializer — see `packages/ts/core/src/entity-definition` in the entifix repository.

## Backends: Effect-native services

Backends compose `@entifix/service-shell` (`effect/http` HTTP server,
`/api/health`, `Layer` DI, graceful shutdown) and compile stage-3 decorators like
entifix, so they import entity classes natively. There is **no Nest**: DI is
Effect Layers.

- **config-service** (`:3190`, Postgres) — source of truth for cross-service
  config. `GET /api/config/:service` returns `ConfigurationPlain` from the
  `configuration` table (migrated + seeded on first boot). Consumers read it at
  boot: frontends resolve their backend URL, backends resolve their `mongo.uri`/`db`.

  It also serves the **operator CRUD** at `/api/configuration…`, behind
  `config:configuration:*` — derived from the `Configuration` entity's own
  `@entity({ domain, key })`, so only `super-admin` (`*:*:*`) holds it. Those routes
  run the same entifix use-cases as every other service, over the relational
  adapter (`makeSqlRepository`). Two rules live in the route layer, not the adapter:
  a row flagged `is_secret` has its value blanked on read and preserved on a blank
  write (**write-only credentials**, and clearing the flag requires supplying a new
  value, or `write` would become a read of every secret in the fleet); and every
  write appends to the append-only `configuration_audit` table in the same
  transaction, recording the actor but never a secret's plaintext.

  The two `GET /api/config…` routes are gated on a shared **`X-Service-Token`**
  (`CONFIG_SERVICE_TOKEN`, with a documented dev default). They cannot be redacted —
  a booting service needs the real connection strings — so the port is no longer
  self-serve. This is fleet membership, **not** service identity: every caller
  presents the same token. The health endpoints themselves stay unauthenticated by
  design.

  Three callers send it: `loadRemoteConfiguration` when a service boots, and — in
  `@entifix/next-shell`, handed the token by `configSourceFor` in
  `@r10c/utils-ts-fleet` — an app's `createConfigRoute` and its **readiness
  probe**. The probe belongs on that list
  because readiness _reads_ the gated route: without the header it sees a `401`,
  reports `degraded`, and the app never becomes Ready despite being healthy, which
  in Kubernetes means a rollout that never takes traffic.

  It verifies access tokens with `jwt.publicKey`/`jwt.keyId` read **from its own
  table via SQL** at boot, never over HTTP from itself — that is what closes the
  bootstrap cycle. Only the public half: config-service verifies tokens and never
  mints them, so it has no use for `jwt.privateKey` and holding it would be a
  second copy of the signing key for nothing.

- **marketplace-admin-service** (`:3101`, Mongo) — serves the product catalog
  through the entifix use-cases. A specification's create draws its `code` from
  a per-organization counter in the same unit of work as the record (see
  [Transactions](#transactions-cqrs-writes)).
- **auth-service** (`:3102`, Mongo + Redis) — serves `UserIdentity`/`EntityIdentifier`
  and owns the credential flow: `register`/`login`/`logout`/`refresh` (see
  [Auth: sessions + tokens](#auth-sessions--tokens)).
- **transaction-service** (`:3103`; Postgres) — the `transaction` slice: the
  flow coordinator. `POST /api/flow/<recipe>` composes a slip and starts it on
  the durable flow engine over the `workflow` store, answering `202`
  ([ADR 0066](adr/0066-flows-run-on-a-durable-workflow-engine.md)). It was
  co-deployed into marketplace-admin-service until #229 split it out, which was
  a `deployments` edit because its store's handle was already named. See
  [Stores, slices & data planes](../docs/_shared/planes.md).
- **marketplace-service** (`:3100`, Mongo) — the storefront's read host and the
  operator's vocabulary host: `catalog-reference` (brands, categories and
  dictionary terms, written by the operator through the back office) and the
  `published-catalog`, `published-vendor` and `order-signals` projections,
  which it alone writes from the bus and serves read-only
  ([ADR 0022](adr/0022-v1-marketplace-module-boundaries.md),
  [ADR 0087](adr/0087-a-suggestion-is-authored-or-learned.md)).
- **stock-service** (`:3108`, Mongo) — the tenant `stock` store: the
  `StockItem` position, the append-only `StockMovement` ledger and the
  reservations a checkout takes through a crossing
  ([ADR 0010](adr/0010-stock-ledger-reservations-and-concurrency.md)).
- **order-service** (`:3105`, Mongo) — the platform `order` store: a checkout's
  `CheckoutGroup` and one `ProductOrder` per vendor
  ([ADR 0069](adr/0069-a-checkout-group-of-per-vendor-orders.md)).
- **payment-service** (`:3106`, Mongo) — the platform `payment` store: capture,
  allocation per order and refund, behind a provider port with a simulated
  adapter.
- **settlement-service** (`:3107`, Mongo) — the control-plane `settlement`
  store: agreements, the commission ledger, runs and payouts, folded from the
  bus ([ADR 0057](adr/0057-settlement-joins-the-sale-to-its-payment.md)).
- **sales-service** (`:3109`, Mongo) — the tenant `sales` store: a vendor's
  selling channels, and the till's `sell` verb, which starts a checkout
  ([ADR 0056](adr/0056-the-counter-sale-is-the-checkout-saga.md)).
- **fulfilment-service** (`:3110`, Mongo) — the tenant `fulfilment` store: a
  vendor's `ShippingOrder`s and the delivery flow's crossing steps
  ([ADR 0070](adr/0070-fulfilment-and-cash-on-delivery.md)).
- **realtime-service** (`:3191`, Mongo) — the `flow-status` projection and the
  one push stream every tab opens
  ([ADR 0072](adr/0072-the-realtime-slice-flow-status-and-the-edge.md)).

Each is the host of exactly one slice, declared in `tools/slices/`; the
register in [\_shared/planes.md](_shared/planes.md) is the list of which
store each owns.

### Where a service's code lives

An app under `apps/*-service` is **composition**: `main.ts`, an `AppLayer`
built with `@r10c/shells-effect-service` (`makeFleetServiceLayer` and the
`fleet*Layer` helpers for config, security, the bus, the outbox and Mongo), its
seed, and the daemons it starts. What it serves and stores is in cells
([ADR 0060](adr/0060-the-implementation-layer-cells.md)):

- `packages/implementation/<domain>/http` — the domain's routes. Entity CRUD is
  `makeEntityRoutes(Entity, { verbs, guard, scope?, prepare?, override? })`
  ([entifix 0010](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0010-entity-routes-are-derived-and-the-repository-comes-from-context.md)),
  bound to storage through the `EntityRepositoryFactoryTag` the host provides;
  a verb that is not CRUD is a hand route beside it.
- `packages/implementation/<store>/{mongo,redis,sql}` — the store's
  implementations of the ports its domain declares.
- The rules themselves — a reservation's quantity check, a commission, an
  offering's lifecycle — are use cases over those ports in
  `packages/business/ts/<domain>`, which is why the same rule can be tested
  without a driver.

A slice that declares no domain (`transaction`) has no business package. Its
start routes live in its shell, `@r10c/shells-effect-transaction`, because they
compose the flow engine no cell may import
([ADR 0064](adr/0064-failures-reach-the-slice-shell.md)).

**A host binds what a cell's routes cannot know.** auth-service's routes are
the `authn/http` cell, written against ports for the identity provider
(`OidcProviderTag`, `ProviderEventVerifierTag`, `ProviderDirectoryTag`), the
published key set and the development mailbox. The app binds them to Zitadel's
clients in `AuthnHostLayer`. Swapping the provider is a change to that binding,
not to a route.

Every port a business package declares ships a contract suite and a double at
the package's `./testing` subpath, and each implementation runs that suite
([ADR 0063](adr/0063-a-cell-reaches-full-coverage-through-fakes-and-contract-suites.md)).

Every service also exposes `GET /api/config` returning its own loaded parameters
(credentials redacted) for diagnostics. Boot order:
`Postgres → config-service → (mongo services)`.

### Health: liveness vs readiness

Every app **and** service answers three endpoints — `/api/health` (unchanged,
what Playwright's `readyPath` waits on), `/api/health/live`, `/api/health/ready`.
They are containerisation-ready today even though nothing is containerised yet.

| Probe     | Question               | Depends on                    | What an orchestrator does  |
| --------- | ---------------------- | ----------------------------- | -------------------------- |
| liveness  | is the process wedged? | **nothing**                   | restarts the pod           |
| readiness | can it serve now?      | Mongo / Redis / AMQP / config | drains traffic, no restart |

**Liveness must never check a dependency.** A liveness probe wired to Mongo
turns a datastore blip into "every replica restarts" — an outage the probe
caused. Readiness answers `200`, or `503 {status:'degraded', failing:[…]}` with
probe **names** only: the endpoint is unauthenticated by necessity, so it never
returns a URI, host, or driver message.

A process that has received SIGTERM answers `503 {status:'terminating'}`
instead, ahead of the cache and without running a probe — nothing is failing,
and a terminating pod is not a degraded one. Liveness goes on answering `live`
throughout: the process is healthy, it is leaving. The drain that follows is
[ADR 0030](adr/0030-failure-retry-and-quarantine-on-the-bus.md)'s and runs as a
`Layer` finalizer, so consumers are cancelled, in-flight handlers finish and the
outbox relay sweeps once more before any connection closes.

**The finalizer's position is the mechanism.** `ShutdownRegistryTag` sits in
`@entifix/business` beside `HealthRegistryTag` and `WiringRegistryTag`, and for
the same reason — a service that gains a bus gains its drain with nothing to
remember. It collects `stop-intake` then `flush` hooks, and `makeServerLayer`
releases them from a finalizer built **between** the composition root and
`HttpServer.serve`: build order `appLayer → drain → serve` gives release order
`serve → drain → appLayer`, so the drain runs with its connections still open. A
signal handler cannot give that — `runMain` interrupts the fiber on SIGTERM, so a
handler racing it drains against a closing client, which is why the SIGTERM
listener in `makeService` does exactly one thing: flip the readiness latch.

Three details the hooks depend on. `channel.consume` hands its tag to the caller
and nowhere else, so `AmqpConsumerSetup` returns tags — without them cancelling
is not expressible — and `cancelConsumers` also latches the connector, because a
shutdown racing a broker reconnect would let `bindAll` re-arm the consumers the
drain just stopped. Cancelling says nothing about the **delivery already
running**: the adapter's settle was `void Effect.runPromise(…)`, tracked by
nothing, so the bus counts in-flight handlers and the same hook waits for them —
counted in the adapter and not on `EventBus`, since a framework-free port has no
deliveries. And the relay's hook is a **`flush`**, not a stop: it interrupts the
sweep daemon and runs one more pass, because an event committed a moment before
SIGTERM would otherwise wait out the _next_ process's 15s interval while the
browser watching the transaction reads `PENDING` for a rollout that succeeded.

Every periodic daemon a slice runs — the relay, and each sweep, reaper and
reconciler — is one loop, entifix's `startPeriodic`: a name, an interval read
from a configuration row at boot, when the first pass runs (`boot`,
`blocking-boot` or `after-interval`) and the shutdown phase that stops it. The
pass cannot fail, so the slice shell folds a failure into its own log line
before handing the pass over (ADR 0064).

The `preStop` grace period ADR 0030 also names is deliberately **absent**:
`infra/local/` holds datastores only, there is no app or service Deployment to
carry the hook, and Kubernetes runs `preStop` _before_ SIGTERM, so nothing in the
in-process sequence depends on it.

Backends build the answer from a **probe registry** (`HealthRegistryTag` in
`@entifix/business`): `MongoHealthProbeLayer`, `RedisHealthProbeLayer`
and `AmqpHealthProbeLayer` ship with the clients they describe, so a service
that gains a datastore gains its readiness probe by merging one layer — nothing
in the service hand-maintains a list that can drift. `makeServerLayer` provides
the registry (`Layer.provideMerge`, so probes and the route share one instance)
and mounts the routes.

A probe also says **what** it is for: `kind` (`datastore` / `broker` /
`upstream`) and `targets`, the logical names it covers — a Store's register name
(`catalog`, `workflow`), an exchange (`entifix.events`), a service (`zitadel`).
Readiness ignores both, and its wire format is unchanged; they exist so the
description below generates from this one registration. `targets` is a **list**
because one connection routinely backs several Stores, and the datastore layers
take it as an argument (`MongoHealthProbeLayer(['catalog', 'stock'])`) because a
client package cannot know a Store's register name.

Two properties the implementation is load-bearing on:

- **Every probe is deadlined** (2s, in the registry). ioredis queues commands
  while disconnected instead of rejecting, so without it `/api/health/ready`
  _hangs_ the moment a datastore disappears — exactly when it must answer.
- **Results are cached ~1s**, so an unauthenticated endpoint cannot be used as
  a free lever on the datastore.

Apps check only their own configuration, never the domain backend: cascading
readiness turns one degraded service into a fleet-wide outage, and a page that
renders against a degraded backend is still worth serving.

### The wiring document: `GET /api/$service`

A third endpoint describes a service's _wiring_ — the slices it hosts, the
stores it opened, the events it published and the subscriptions it bound, the
upstreams it calls ([ADR 0031](adr/0031-a-service-describes-its-own-wiring.md)).
It is a sibling of `/api/config`, never part of it: config serves the _inputs_ a
service was given (values, redacted); this serves its _shape_.

It is mounted by `makeServerLayer`, like the health routes, so a service gains
it by composition. `ServiceDefinition` carries one new field, `slices` — it
cannot be derived, because `EventSourceTag` names only the _emitting_ slice and
one deployment may host several (none does today; co-deployment is the
reversible move of [ADR 0021](./adr/0021-consolidating-the-fleet-into-five-deployments.md)). Stores, brokers and upstreams come from the probe registrations;
publishes and bindings come from a `WiringRegistry` the AMQP adapter records
into as it publishes and subscribes, so the document reports what the process
**did**, not what a declaration says.

Three endpoints, one process, three different gates — liveness stays
process-only, readiness stays unauthenticated and names-only, and the
description is **service-token gated** because it is a map of the system.
**Logical names only**: `catalog`, never `mongodb://…` and emphatically never
`tenant_<organizationId>`, which would make it an organization enumerator.

The value is the **diff**, not the document. `pnpm run dev-infra:map` walks the
fleet and prints it; `--check` fails when something _observed_ is not
_declared_ — an emitted event no hosted slice declares, a store opened that none
declares, a queue bound on an undeclared pattern, a slice hosted by a deployment
its declaration does not list. Declared-and-never-observed is printed as an
advisory rather than asserted, because a fleet that has just booted has emitted
nothing.

Clients recover on their own rather than being restarted: Mongo and Redis retry
the initial connect with backoff (30s window, so a service that boots while
infra is still rolling out survives), and Redis carries an explicit
`retryStrategy` plus `enableOfflineQueue: false` so a dropped connection
re-establishes and commands fail fast meanwhile. Measured on a live stack:
`ready` → Redis scaled to 0 → `503 failing:["redis"]` → Redis back → `200`
within 7s, no restart. **amqplib has no recovery of its own**, so
`AmqpChannelTag` carries an `AmqpConnector` (`withChannel` / `addConsumer`)
rather than a channel: it reopens on demand, retries a call once on a dead
channel, and re-registers every consumer against the new channel, because a
subscriber's queue died with the old connection and nothing else rebinds it.
Binding is tracked per channel (`Consumer.boundTo`), or a consumer registered
while the first connection is still opening binds twice and folds every event
twice. Connecting stays **eager** at boot, so an unreachable broker fails startup
rather than leaving a service up with a silently dead bus; the reopen is lazy,
which is why the outbox relay's 15s sweep is what heals a dead subscriber — a
service that consumes but never publishes would not heal on its own. Its
probe runs through the connector for the same reason — a failed passive
`checkExchange` closes the channel, so probing a held one was itself a way to
break the bus.

## Observability & tooling

Instrument once against **OTLP** (vendor-neutral), so the storage backend is a
swappable seam — Grafana Cloud in production (via an OpenTelemetry Collector),
`grafana/otel-lgtm` locally. The full decision is [ADR 0001](adr/0001-observability-and-tooling.md).

- **`@entifix/tooling`** is a framework-free leaf (built on the OTel
  standard, _not_ an Effect wrap, so the browser and Next server can use it too).
  `/logging` exposes `createLogger({ service, level, sink, redact })` over a
  pluggable `LogSink`; every record carries the service, an OTel `SeverityNumber`,
  and — when a span is active — the `trace_id`/`span_id`, so logs join their
  traces. Sinks pick the transport: `makeStdoutJsonSink` (cluster → Collector
  filelog), `makeOtlpHttpLogSink` (dev → otel-lgtm; batches + interval-flushes),
  the `LogSink` interface for anything else. `/tracking` holds the `Tracker`
  interface (product analytics — a _separate_ concern from logs, backed by
  PostHog via `@entifix/posthog`, never routed into Loki/OTel).
- **Do not wrap OpenTelemetry in a `Context.Service`** — it is cross-cutting and
  already vendor-neutral. The product-analytics SDK _is_ wrapped (a real vendor).
- **Composition** happens at the existing roots, never in the shared packages: a
  service merges an observability layer into its `AppLayer` (replaces Effect's
  default logger with the tooling logger + stands up the OTel tracer and meter),
  reading `logging.level`/`logging.sink`/`otel.endpoint` from config-service.
  The **factory** ships from `@entifix/service-shell` — `makeObservabilityLayer`
  beside `observabilityFromConfiguration(store, serviceName)`, which performs that
  read — the way `MongoHealthProbeLayer` ships from the Mongo client. Only the
  merge is per service, and all four do it. config-service is the one that cannot
  read its configuration over HTTP (it _is_ config-service), so it hands the helper
  the `ConfigurationClient` it builds from its own table.

**Metrics reach the Collector through the same layer as the spans.**
`observability.ts` passes a `PeriodicExportingMetricReader` over an
`OTLPMetricExporter` into the one `NodeSdk.layer` that already carried the span
processor — one layer for both signals, so the OTel `Resource` is built once and
a metric cannot disagree with its spans about `service.name`. Nothing registers a
producer by hand: `NodeSdk` wires the reader through `@effect/opentelemetry`'s
`Metrics.layer`, whose `MetricProducer` reads **Effect's own metric registry**,
so `Metric.counter(…)` at any call site is exported and a domain counter stays
one line where it is incremented. The export interval is `otel.metricIntervalMs`
(60s default); `otel.endpoint` is **optional** — absent _or blank_, since the
operator CRUD writes empty strings and `''` would aim the exporters at a
relative path that resolves against nothing — and with none the layer still
builds: logs fall back to the stdout sink and neither exporter exists, because
an unreachable telemetry destination must not take the service down. #185 built
this and #186 the first metric set: bus published / publish-failed / consumed /
failed, outbox depth, oldest-entry age and quarantine count per tenant database,
and transactions by state. A consumer-side failure carries no event name (a
poison message has none), which ADR 0001 records. Its second limit is gone: the
adapter now quarantines every message itself, so `bus_events_quarantined_total`
counts them by subscription and category (entifix 0.10.2). #206 provisioned the dashboard those metrics
are for: `infra/local/otel-lgtm/dashboards/` is grafted into the image's own
provisioning directory with `subPath` — a whole-directory mount there would
shadow the dashboards and datasources the image ships — so **r10c — Bus &
Outbox** is at `:30000`, re-read on every pod boot including the restarts that
wipe the data behind it.

**The Effect→tooling logger bridge had two silent faults, and both are the kind
that pass every test.** Under Effect 3 the level's `label` was **upper case**
(`"ERROR"`, `"WARN"`, `"DEBUG"`) and the mapper switched on
`'Error'`/`'Warning'`/`'Debug'`, so no case ever matched and every log in every service was emitted at `info` — an
`Effect.logError` reached Loki as `severity_text: INFO`, invisible to any
level-based alert while still present in the log, which reads as "the service has
no errors". And `annotations` was destructured away and never forwarded, so every
`Effect.annotateLogs` was discarded, the outbox relay's tenant and event id among
them. Both were found by querying Loki on a live pass, not by a test: the e2e's
assertion was `expect(['debug','info','warn','error']).toContain(record.level)`,
which every record satisfied _because_ every record was `info`. Effect 4's
`LogLevel` is the string union itself (`'Error'`, `'Warn'`, `'Debug'`), and the
mapper is now typed against it, so a misspelt case no longer compiles; the
annotations live on the fiber (`References.CurrentLogAnnotations`) rather than
in the logger's arguments. `observability.spec.ts` now pins each level to its own `severityNumber` and
asserts annotations arrive as attributes. Two related traps: the logger's `error`
takes `(message, error?, attributes?)`, so passing attributes positionally as the
second argument files them as the cause and loses them again; and Effect's own
minimum level is `Info`, so an `Effect.logDebug` is dropped before any logger sees
it regardless of the configured `level`.

**A declared metric's name is not its Prometheus name.** A metric's registry key
includes its **description**, so a reader that rebuilds one by name without it
addresses a different series that is permanently zero — the metric objects are
exported and every spec imports them rather than re-declaring. A dimensionless
gauge arrives with a `_ratio` suffix (the OTel convention for unit `1`), so
`outbox_pending_entries` is queried as `outbox_pending_entries_ratio`; counters
are unaffected, and a real unit is set as a **`unit` attribute**
(`Metric.withAttributes({ unit: 's' })`), which is the only form
`@effect/opentelemetry` reads and which also adds a constant label. An **absent series is not a zero**:
an empty outbox reports an age of `0` and `countByState` fills every state
including the ones at none, because a series that stops being reported reads on
most dashboards as "no data" — indistinguishable from a broken exporter at
exactly the moment a healthy fleet looks idle. `or vector(0)` is honest only
after a `sum()` with no `by`; on a grouped query it invents a series carrying no
labels.

Two Effect/OTel gotchas the reference wiring handles: `@effect/opentelemetry`
does not register an OTel context manager (the service registers
`AsyncLocalStorageContextManager` so the active span is visible to the logger),
and the tooling logger must **replace** Effect's loggers rather than join them
(`Logger.layer([…])` sets the fiber's current loggers outright), or every record
would be written twice.

## Auth: sessions + tokens

**Zitadel authenticates; r10c authorizes** ([ADR 0016](./adr/0016-zitadel-authenticates-r10c-authorizes.md)).
auth-service is an OIDC client and holds no credential of any kind — no hash, no
lockout ledger, no `PasswordHasher`, and no `AccountRepository` method that could
read or write a secret. What it keeps is the session (approach B — opaque session

- short-lived signed token, chosen over a bare JWT so a session is revocable):

* `POST /api/auth/oidc/start` mints a PKCE pair (`@entifix/zitadel`) and
  stashes `{codeVerifier, nonce, redirect}` in the one-time token store. The token
  it mints **is** the `state`: unguessable, single-use, TTL'd and hashed at rest
  is exactly what a `state` handle wants, so there is no second value to keep in
  step. The verifier never leaves the server, which is what makes a **public**
  client (no secret) safe.
* `POST /api/auth/oidc/callback` consumes that token — which is the CSRF check and
  the replay check in one, since an unknown or spent `state` never reaches the
  token endpoint — exchanges the code, and verifies the `id_token` with
  `algorithms: ['RS256']` pinned and the `nonce` compared separately. It then
  resolves the `sub` to a `UserIdentity`, **provisioning one at `role: user` on
  first sight** through the same `registerUserUCFactory` an administrative create
  runs, projects the identity attributes, and calls the unchanged
  `establishSession`: `SessionStoreTag.create` mints an opaque session id in
  Redis (the revocation handle — `@entifix/redis`'s
  `RedisSessionStoreLayer`), and `TokenServiceTag.sign` (`@entifix/jwt`'s
  jose-backed RS256 service) mints a short-lived access token carrying only
  `userId`/`subject`/`sessionId`/`roles`/`activeOrganizationId`/`partyRole`.
* **One writer per field.** Two records exist for one person and only one system
  writes each member: Zitadel owns the password, MFA enrolment, social links, the
  email/username identifier values and `displayName`; r10c owns `role`, `status`,
  party, devices and sessions. The local copies of Zitadel-owned attributes are
  **projections**, overwritten from the verified `id_token` on every callback —
  they can lag a change made at the provider but cannot diverge from it, because
  nothing here is ever the thing that was edited.
* **Provisioning is local-first with repair on retry, not a saga.** The local
  record goes first (it owns the role and the party), the Zitadel human second. A
  failed provider write leaves an account with no `external-subject`: it cannot
  sign in, it is listed like any other, and re-submitting the same form repairs
  it. One legible half-state beats a compensation that can itself fail — and the
  saga engine could only ever have covered the rarer path, since the callback's
  auto-provisioning must return a session synchronously.
* `POST /api/auth/refresh` slides the live session (`touch`, **clamped to its
  `absoluteExpiresAt`**) and mints a fresh access token — this is where the short
  token TTL becomes real revocation: once `logout` calls `SessionStoreTag.revoke`,
  the next `refresh` (or direct `read`) 401s even though old tokens haven't
  expired yet.
* **Session lifetime is sliding-under-a-ceiling**: idle 1 day, absolute 7 days,
  in one `scope:shared` module (`business-ts-authn/values/session-policy.ts`);
  the access token's lifetime is the `session.accessTokenTtlSeconds` row
  (seeded 15 min), read into `AccessTokenLifetimeTag`. What slides the session
  is _user_ activity, not traffic: `requirePrincipal` stays stateless and never
  reads Redis, so the browser's `useSessionRefresh` hook (`@entifix/next-shell`)
  refreshes at 80% of the current token's life — scheduled from the
  `expiresIn` each refresh answers, so it follows the row — and **stops after
  15 minutes without interaction** —
  an abandoned tab lets its session age out. See
  [ADR 0004](adr/0004-session-lifetime-devices-and-recovery.md).
* **Sign-out is two steps.** `POST /api/auth/logout` revokes the Redis session
  _and_ returns an RP-initiated `endSessionUrl`, built from the `id_token` the
  callback stashed under the session id in Redis. That token is deliberately not
  put in the session's `attributes` bag, free as that would have been: attributes
  travel into every `Principal` the service returns, including `GET /api/me`,
  which a Next server layout hands to the browser. Every sign-out control
  navigates to the returned URL — clearing our cookies alone leaves someone
  "signed out" who is one click from being let straight back in with no prompt.
* **Sign-out also arrives from the other direction.**
  `POST /api/auth/backchannel-logout` is what Zitadel calls when a session it
  owns ends, and without it the r10c session survived to its seven-day ceiling
  while `refresh` kept minting. The mapping is a second Redis index next to
  `oidc:id-token:` — `oidc:sid:{sid}`, a **set**, because one provider session
  can open several of ours — written from the `sid` claim of the verified
  `id_token` at callback. The route is unauthenticated by necessity (the caller
  is a server) and the token's signature is the authentication:
  `verifyLogoutToken` shares one pinned-`algorithms` verifier with the id_token
  path and then requires the back-channel `events` claim, a `sub` or `sid`, and
  **no `nonce`** — that absence is what stops a stolen `id_token` being POSTed
  here. A `sid` revokes exactly its sessions; only a `sub`, or a `sid` that
  resolves to nothing, falls back to `revokeAllForUser`. Unknown ids answer
  `200`, so the endpoint is not an oracle. See
  [ADR 0017](adr/0017-back-channel-logout-from-the-identity-provider.md).
* **A logout token covers a session ending, not a user ending.** Deactivating a
  user in Zitadel fires no token at all — measured — so
  `POST /api/auth/provider-events` takes that half over an **Actions v2** event
  execution: `user.deactivated`, `user.locked` and `user.removed` reach one
  `restAsync` target, and the handler resolves the payload's `aggregateID` (the
  same `sub` the identifier rows carry) and calls `revokeAllForUser`. Its
  authentication is an HMAC rather than a JWT — `ZITADEL-Signature` over
  `"<timestamp>.<raw body>"`, verified against a per-target signing key from
  config-service, empty key meaning reject — which is why it lives beside the
  OIDC client rather than inside it, and why the body is read raw. It does not
  touch `UserIdentity.status`: nothing projects status back from the provider, so
  writing one here would outlive a reactivation. See
  [ADR 0019](adr/0019-provider-user-lifecycle-events-revoke-sessions.md).
* Every route returns JSON (`accessToken`/`sessionId`/`expiresIn`/
  `sessionExpiresIn`/`principal`); auth-service itself sets no cookies. Each Next
  app owns turning that JSON into httpOnly cookies via its own
  `POST /api/auth/*` route handlers (`apps/*-app/src/app/api/auth/*`,
  `apps/*-app/src/lib/session.ts`): `entifix_sid` and `entifix_at`, **both sized to the
  session, not to the token** — a cookie that dies with the token makes an
  expired token indistinguishable from no session, which is what used to sign
  everyone out every 15 minutes. The shared refresh handler is
  `createRefreshRoute` from `@entifix/next-shell/server` — anything a route
  handler or server layout _calls_ must ship from `/server` so it is never
  reached through the client surface and stamped as a client reference;
  each app mounts its own, since cookies are per-origin. A `proxy.ts` per
  app (Next 16's name for middleware) does a presence-only check on `entifix_at` — back-office-app classifies
  paths (`/` bounces when authenticated, `/account/*`+`/users` require a session;
  there is no third class any more, because sign-up and recovery are screens at
  the provider) — with the real signature
  verification left to the backend the page calls (`requirePrincipal` below).
* **Account self-service** lives in `shells-next-auth`, mounted by
  back-office-app at the same origin as everything else (`/account`,
  `/account/security`, `/account/sessions` — the three destinations in
  `ACCOUNT_DESTINATIONS`). The `AccountMenu` in the back-office top bar links to
  them with a plain locale-prefixed path; `accountUrls` and the absolute
  cross-origin URLs are gone with the second app that needed them.
  `/account` sits in its own `(account)` route group, because the
  `(back-office)` layout additionally demands `authn:user-identity:read` and a
  plain `user` must still reach their own account.
* **Devices** are an opaque `entifix_did` cookie plus a `userAgent()`-parsed label,
  captured at the app edge and stored durably as `UserDevice` in Mongo. They are
  a label for the session list and for "new device signed in" notifications, and
  **never an authorization input**.
* **Recovery, MFA and rate limiting are Zitadel's.** There is no reset token, no
  `forgot` endpoint and no attempt limiter here, because there is no password to
  reset or to guess; ADR 0016 supersedes those sections of ADR 0004. Provider mail
  lands in **Mailpit** in the local lab, and `/account/security` links out to the
  provider's own self-service for password, second factor and linked accounts.
  `OneTimeTokenStoreTag` survives, repurposed: it now backs the pending
  authorization above rather than a recovery link. `GET /api/dev/outbox` also
  survives, carrying the notifications r10c still sends — which are about
  _sessions_ (`NewDevice`, `SessionsRevoked`) — and still 404s in production.
* Downstream services that need to authorize a request (e.g.
  marketplace-admin-service) never call auth-service or touch Redis on the hot
  path: `requirePrincipal` (`@entifix/service-shell`) reads
  `entifix_at` (cookie or `Authorization: Bearer`) and verifies it statelessly via
  `TokenServiceTag` — a Mongo/Redis-free `401` check. A handler that needs the
  richer, volatile session `attributes` reads Redis directly by `sessionId`.
* **Tokens are RS256 and only auth-service can mint one.** It alone resolves
  `jwt.privateKey`; every other service resolves `jwt.publicKey` + `jwt.keyId` and
  is structurally incapable of forging a principal. `verifyAccessToken` pins
  `algorithms: ['RS256']` — without it jose honours the token's own `alg` header
  and the public key, which `/.well-known/jwks.json` hands to anyone, would be
  accepted as an HMAC secret. auth-service serves that JWKS endpoint for
  consumers holding no fleet configuration (a browser, an edge runtime); no fleet
  service reads it, so verification never depends on auth-service being up. See
  [ADR 0015](./adr/0015-asymmetric-access-tokens-and-the-party-role-claim.md).
* **A session carries the population it belongs to.** `partyRole`
  (`customer`/`vendor`/`operator`) is resolved once at sign-in by
  `SessionScopeResolver` — the same party→membership lookup that answers
  `activeOrganizationId` — stored on the session and re-signed unchanged on
  refresh. It exists because an absent organization means _both_ a buyer and an
  operator, and the difference in reach is enormous. It is routing context, never
  a grant.
* **`GET /api/config` is unauthenticated, so it blanks flagged secrets.**
  `ConfigurationItem.isSecret` is propagated from config-service's `is_secret`
  column and `redactConfiguration` blanks it. The URI credential mask alone was
  not enough — a signing key is not a URI.
* `SessionStoreTag`/`TokenServiceTag` are framework-free contracts in
  `@entifix/business` (`sessions/`, `tokens/`); `@entifix/redis`,
  `@entifix/jwt` and `@entifix/zitadel` are their concrete
  adapters. That layering is what made the swap cheap: `establishSession` and
  every downstream use-case were untouched, and the change was confined to how a
  credential gets verified.

## Authorization: role aspects + permissions

Authentication answers _who_; this answers _what_. The whole policy lives in
`@entifix/authz` (`layer:business`, `scope:shared`) — pure and
Effect-free apart from the DI tag, so the identical check runs in a service, a
Next server component, the Next proxy and the browser. See
[ADR 0002](./adr/0002-authorization-roles-and-abac.md).

- **The aspect is a role on the user.** `UserIdentity.role` is one of `user` ‹
  `admin` ‹ `super-admin`, declared with `@accessor({ type: 'enum', … })` so it
  renders in `EntityTable`/`EntityForm` and is filterable server-side for free.
  `authSubjectFromUser` projects it into `AuthSubject.roles` — the single point
  where it enters the session, the token claims and every `Principal`.
- **A permission is `<domain>:<entityKey>:<action>`**, derived from the entity's
  own `@entity({ domain, key })` metadata (`permissionForEntity(Ctor, action)`),
  with `*` as a wildcard segment on the granted side. One vocabulary for guards,
  nav items and UI; a new entity becomes guardable with no new vocabulary.
- **Grants come from roles at each consumer**, not from the token. The token
  still carries only `roles`; `ROLE_PERMISSIONS` expands them via
  `can(roles, permission)`. A role or status change **revokes that user's
  sessions**, so a demotion is immediate rather than waiting out the 15-minute
  access TTL.
- **`PolicyDecisionTag` is the ABAC seam.** `decide({ subject, resource, action,
context })` is already attribute-shaped; `makeStaticPolicyDecision()` ignores
  `context` and consults the role table. Swapping in a rule engine is a change of
  `Layer`, not of call sites.
- **Enforcement is layered, and only the last layer is security.** Next
  proxy does a cookie presence check (a fast bounce); the server-rendered
  layout filters nav with `can(...)` and gates back-office-app's `(back-office)`
  route group; the
  service guard `requirePermission` (`@entifix/service-shell`) verifies the
  token and asks the policy — `401` unauthenticated, `403` denied. The role gate
  sits in the server layout rather than the proxy to keep verification off every
  server render; under RS256 it would only need `jwt.publicKey`, which is served
  openly at `/.well-known/jwks.json`, so the original "never copy the secret"
  reason has lapsed while the placement has not
  ([ADR 0002](adr/0002-authorization-roles-and-abac.md), revised).
- **How each layer gets the roles** differs, on purpose. A **presentation**
  decision (which nav entries to render) reads them with `unverifiedClaims`
  (`@entifix/jwt`) — the cookie is decoded, _not_ verified. The same
  read also yields the organization and its entitlements, which is the nav's
  second ceiling ([ADR 0037](adr/0037-entitlement-aware-navigation.md)). Forging it
  shows someone a menu; every route behind it still goes to a service that
  verifies properly. That avoids a service round trip per server render. A
  **real** decision — the `(back-office)` route group's gate — resolves the
  principal from auth-service's `/api/me` instead, and fails closed when it
  cannot.
- **Escalation:** `canAssignRole` allows creating/promoting at or below the
  actor's own tier; an edit additionally requires outranking the target's
  _current_ role and forbids acting on yourself. Creating a user always runs
  `registerUserUCFactory` (identifier uniqueness and this guard — the hashing
  went with the credential), never a
  generic entity write; public signup is pinned to `user`. A refusal is a
  `ForbiddenError` → **403**, distinct from an identifier conflict (409).
- **Browser → service traffic is same-origin.** Catalog adapters call
  back-office-app's `/api/admin/[...path]` proxy, which forwards the cookie
  upstream as a bearer token; the app's `/api/config` rewrites the service domain
  to that path before the browser sees it. A cross-origin `fetch` to `:3101`
  carries no cookie — host-scoping decides which host _stores_ it, not which
  requests send it — so the guard would answer 401 to every browser read.

## Tenancy: resolving the organization's storage

Authorization answers _what_; this answers _whose data_. Which capability lives
in which plane is
[BUSINESS-ARCHITECTURE.md → Stores, slices, and data planes](./BUSINESS-ARCHITECTURE.md#stores-slices-and-data-planes);
the reasoning is [ADR 0006](./adr/0006-multitenancy-planes-and-tenant-storage.md).
What follows is the mechanism.

The vocabulary for ownership is `Domain → Store → Slice → Deployment`
([ADR 0020](./adr/0020-stores-and-slices.md)): the handle resolved below is the
`catalog` **Store**, whose `partitioning` is `per-organization` and whose owning
**Slice** is `marketplace-admin`. The plane belongs to the store, not to the
entity.

**Entities are organization-agnostic.** No `organizationId` member, no tenant
filter, no discriminator column. Isolation is _which database handle the request
resolves to_ — so a query cannot leak by omission, because there is no column to
forget. A discriminator makes every missing `WHERE` a silent breach; this makes
the same mistake impossible to write.

The path from cookie to collection has four steps, each in a different layer:

1. **The session names the organization.** auth-service resolves it at login —
   `individual` by `userId`, then `membership` by `partyId`, preferring
   `isDefault` — and stores it on the session record so a refresh preserves it.
   The lookup is party → membership rather than user → organization because a
   `UserIdentity` is an account, an `Individual` is the person, and a
   `Membership` is that person's participation in one organization.
2. **The token carries it.** `TokenClaims.activeOrganizationId`
   (`@entifix/business`) → `Principal.organizationId` (`business-ts-authn`).
   It is a **first-class field, deliberately not in `attributes`**: attributes
   are ABAC decision inputs, the organization is a storage routing key, and the
   two must not share a blast radius. A party with no membership — a buyer, an
   operator — resolves to `undefined`, which is a normal answer, not a failure.
3. **The guard requires it.** `requireOrganization(permission)`
   (`@entifix/service-shell`) composes over `requirePermission` and hands
   the id to the handler. No organization → **`409 noActiveOrganization`**, not
   `403`: the caller is authenticated _and_ permitted, but the session names no
   storage to read. The value comes from the verified token and nowhere else — a
   path or body parameter naming an organization would be caller-controlled,
   which is the whole failure the guard exists to prevent. This is also why a
   `super-admin` holding `*:*:*` does **not** reach a tenant's data: a wildcard
   grant widens permissions, never scope.
4. **The resolver returns the handle.** `TenantDatabaseResolverTag`
   (`@entifix/business`) is the port; `makeMongoTenantResolver(client, prefix)`
   (`@entifix/mongo`) is the adapter, returning
   ``client.db(`${prefix}${organizationId}`)``. It validates the id against
   `/^[a-zA-Z0-9_-]+$/` and the 63-char Mongo limit before assembling the name,
   and never echoes a rejected id — that check is the file's security boundary.

Two invariants hold the design up:

- **The handle is request-level, never a `Layer`.** `MongoDatabaseLayer`'s
  boot-time scoped `Layer.effect` _is_ the connection pool; `client.db(name)` returns a
  handle, not a connection, so N organizations share one pool and one socket set.
  A `Layer` per request would rebuild the pool per request. The resolver is built
  by `fleetTenantMongoLayer` in `@r10c/shells-effect-service` and composed by
  each per-organization slice's shell, the only place that knows which driver
  backs the port; `MongoClientTag` and
  `MongoDatabaseTag` come from **one** acquire via `Layer.scopedContext`, because
  two layers would mean two pools.
- **The name derives from the organization id**, never from a mutable attribute
  such as a slug, so renaming an organization cannot strand its data. Mongo
  creates a database lazily on first write, which is why provisioning is a
  control-plane record plus this naming convention, with no `CREATE DATABASE`
  step to fail halfway ([ADR 0011](./adr/0011-organization-provisioning-and-migrations.md)).

**The payoff was the `guarded` helper in what was then
`apps/marketplace-admin-service/src/routes.ts` (the routes are now cells,
[ADR 0060](adr/0060-the-implementation-layer-cells.md)).** Every catalog route already
resolved its database inside the request (`const db = yield* MongoDatabaseTag`),
so re-providing that one tag with the organization's handle moved the whole
catalog onto the tenant plane — six routes redirected, and no use-case, entity,
repository, filter translator or envelope touched. That substitutability is the
reason the handle is resolved per request instead of baked into a `Layer`, and it
is the design's central claim.

`TenantDatabaseResolver<THandle>` is generic over the handle so a Postgres
adapter — where the same idea is a schema on a shared pool rather than a separate
database — satisfies the port without a call-site change
([ADR 0013](./adr/0013-tenant-storage-on-postgres.md), Proposed). An operator
crossing into a tenant is an explicit, audited re-mint using this same
mechanism, never an implicit resolver bypass: a `Crossing` record is written,
then a session for the shop whose token carries entifix's `acting` mark, which
the fleet policy reads — a read-only crossing may only read
([ADR 0012](./adr/0012-operator-cross-tenant-access.md)).

## App & port convention

`-app` frontends bind **300N**, `-service` backends bind **310N**, cross-cutting
platform services use **319x** (the domain index `N` is shared per frontend/backend
pair; infra exposes minikube NodePorts at `30000 +` the canonical port). The full
port table is the single source in [_shared/ports.md](_shared/ports.md).

## Transactions (CQRS writes)

Reads and writes are direct. `@entifix/transactions` holds the contracts a write
that announces itself needs — the unit of work, the outbox and inbox, the
flow-engine port — and the engine's mechanisms: the circuit breaker, the
bulkhead, the retry budget and the outbox relay. A flow that spans slices runs
on the durable engine in `@entifix/workflow`
([ADR 0066](adr/0066-flows-run-on-a-durable-workflow-engine.md)); the single-step
`202` engine, its lock and sequence services and the passive tracker are gone,
and the one write that used them, a specification's unique `code`, is a plain
unit of work drawing the code from a per-organization counter (#463).

**A write that announces itself is one unit of work**
([entifix 0009](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0009-a-unit-of-work-the-outbox-inbox-and-command-claim-join.md)).
`UnitOfWork.run(body, { claim?, replay?, afterCommit? })` gives the body one
transaction, records the events it `emit`s into the outbox in that transaction,
and takes at most one claim — an event's (`consumer` + `eventId`, so a fold runs
exactly once) or a command's (`Idempotency-Key`, so a redelivered flow step answers
what the first attempt decided). A body that fails with its own reason is
`aborted` and wrote nothing; `afterCommit: drainOutboxNow(db)` publishes before
the sweep would. Every outbox, inbox and command-claim site in the fleet runs on
it — a driver session opened by hand for one of those is the copy it replaced.

**A flow that spans slices runs on a durable workflow engine**
([ADR 0066](adr/0066-flows-run-on-a-durable-workflow-engine.md)). A recipe names
fragments by `id@n` — each declared by the domain that owns the step, classified
`compensatable` / `pivot` / `retriable` / `wait` — and the coordinator composes
it, from what it verified, into a pinned, validated slip
([ADR 0065](adr/0065-use-case-resolution-and-the-routing-slip.md)). It is **data
rather than a class** because an orchestrator knowing checkout's steps would have
to import several domains, and a `business:domain` package may not import
another. The engine runs the slip on Effect Workflow over the Postgres
`workflow` store, each step an Activity keyed on the flow and the step and
called over [ADR 0023](adr/0023-service-to-service-tenant-crossing.md)'s
crossing with a flat body of what the step was given and what earlier steps
bound. A start answers `202`, and the flow's outcome reaches a browser as a
`flow.*` push from the realtime slice
([ADR 0072](adr/0072-the-realtime-slice-flow-status-and-the-edge.md),
[ADR 0073](adr/0073-the-optimistic-contract-settles-by-push-and-catches-up-from-flow-status.md)).

**An event ships with the write**
([ADR 0028](adr/0028-the-transaction-id-is-the-clients-and-its-event-ships-with-the-write.md)).
Nothing publishes directly. Every event goes to the outbox in the same
transaction as the entity, and a relay carries it to RabbitMQ. The outbox
collection lives in the **tenant** database beside the entity: same database
keeps the transaction single-shard, and an outbox holds event payloads, so a
control-plane one would move a whole offering out of the tenant plane the day
`catalog.published` rides it. Delivery is **at-least-once** — a consumer that
must not fold twice dedupes on the message's own `event.id`.

This needs a replica set, so local Mongo runs as a single-node one; production is
three nodes. Dev has no elections and no lag, so two rules are in the code rather
than left to production: drive every transaction with `session.withTransaction`
(an election aborts with a `TransientTransactionError` the _application_ must
retry), and draw a counter with `$inc` **inside** the unit, so a retried unit
draws again rather than burning a code. `directConnection=true` on the local URI is local only —
against a hosted set it would defeat failover.

**Every bus message is an `event` envelope, and the exchange routes**
([ADR 0029](adr/0029-the-event-envelope-and-a-routed-bus.md)). `meta` gained an
optional `event` block — `name`, `id`, `source`, `at`, `correlationId` — and
`meta.entity` became optional with it, because a message about a settlement _run_
has no entity to name. The dividing rule is that **`meta` describes the message
and `data` describes the occurrence**, which is why a correlation id is metadata
and an outcome's `code` is not.

`EventBus` is typed on `DomainEvent` rather than on `TransactionEvent`, so
ADR 0009's catalog publication travels in the same envelope rather than inventing
a second framing. `source` is the emitting **slice** — not the deployment, which
co-deployment moves, and not the domain, of which a slice may hold several — and
it is for routing, observability and audit, **never a consumer branch**: a
handler that behaves differently depending on who published re-couples the
services the bus decoupled.

The exchange is `entifix.events`, type **topic**, published to with `event.name`
as the routing key; `subscribe` takes the pattern the subscriber declared in
`tools/slices/`, so the register is executable at the transport instead of prose
about it. It is a new exchange rather than a redeclared one because a broker will
not change an existing exchange's type. `@r10c/slices` now asserts that every
subscribed event has a slice declaring it published, that no slice subscribes to
its own, and that every name is routable.

**A payload is a whole fact, and its contract is committed**
([ADR 0078](adr/0078-a-new-module-joins-through-complete-events-and-starts-from-a-snapshot.md)).
A publisher builds `data` member by member from the registered Schema, never
by serializing an entity, and the members a module keeps books from are
required. `tools/slices/event-contracts.json` holds every registered event's
JSON Schema and a fingerprint. A changed, added or removed contract fails
`@r10c/slices` with the name of every slice that subscribes to it, because those
consumers move in the same change. There is no version in the routing key and no
dual publish. Once they have moved, `UPDATE_EVENT_CONTRACTS=1 pnpm nx test
@r10c/slices` rewrites the file, and the lab is reset. A `planned` slice's
subscription counts as a listener. That is how `stock-movement.recorded` is
published before the module that keeps books from it exists.

**What happens when a message cannot be processed is decided, and most of it is
built** ([ADR 0030](adr/0030-failure-retry-and-quarantine-on-the-bus.md)).
Until #177 a failed handler and a malformed payload both ended in
`nack(message, false, false)` against a queue with no dead-letter exchange, so
the message was **discarded**; and a subscriber's exclusive queue died with its
connection, so anything published while it was down was dropped by the broker
even though the outbox had recorded it sent — the durability chain ended one hop
short of the consumer.

0030 separates three failure classes: **transient**, republished by the
adapter with its attempt count in `x-entifix-attempts` and quarantined at the
subscription's `maxAttempts` (the broker does not count a requeued nack, so
`x-delivery-limit` only bounds a crashed consumer's redeliveries); **poison**, quarantined without a single retry, because a payload that
cannot be deserialized never becomes deserializable; and a **business failure**,
which is not the bus's concern at all, having been processed successfully and
produced its own event. A subscription declares its shape — `work`, a named
durable quorum queue replicas share and that accumulates while the consumer is
gone, or `broadcast`, the exclusive queue for a consumer every replica must
receive — and failures route to `entifix.events.dlx` with a
`<queue>.quarantine` per queue, never one shared, since replaying a mixed
quarantine redelivers another subscriber's messages. The queue is named after
the **subscribing** slice, which is not `EventSourceTag`: that names the
emitter, and one deployment hosts several slices. On the publisher side the
outbox relay has a ceiling, so an entry that can never publish is quarantined
and skipped rather than blocking that tenant's outbox forever.

#177 and #179 built that, and #146 is unblocked. What remains is #178's
`TransactionInbox` — claiming `event.id` in the same storage transaction as the
side effect, which is why a subscription carries no `dedupe` declaration yet —
and #180's graceful shutdown.

The engine gains two more consumers as the business domains land, both
cross-plane and both already designed: **catalog publication**, which projects a
vendor's approved offerings from tenant storage into the platform-scope
marketplace catalog ([ADR 0009](adr/0009-catalog-authoring-and-publication.md)),
and **checkout**, whose compensation releases a stock reservation when the order
write fails ([ADR 0010](adr/0010-stock-ledger-reservations-and-concurrency.md)).
Both are the "cross-domain write goes through a flow, never one transaction"
rule in practice.

## Workspace tabs & client data layer

The marketplace-admin frontend has a **browser-like tab workspace** backed by a
client data layer where **TanStack Query wraps the Entifix use-cases** (it caches
and orchestrates; the Effect UC/adapter pattern is untouched). Client state lives
in Zustand + IndexedDB, server state in the query cache, and a framework-free
`ReactiveChannel` port carries a reactive stream — server-sent, same-origin and
scoped per connection
([ADR 0036](adr/0036-the-reactive-stream-is-server-sent-and-same-origin.md)); the
back office mounts none since the tracker it read left (#463). Full
design: [FRONTEND.md → Workspace tabs](./FRONTEND.md#part-2--workspace-tabs--the-client-data-layer).

## Current domain structure

The capability map, the ODA/SID naming behind it, and each domain's data plane
are in [BUSINESS-ARCHITECTURE.md](./BUSINESS-ARCHITECTURE.md). What follows is
what exists in the tree today.

The plane noted on each domain below is **derived**: a domain's entities live in
exactly one **Store**, and the plane is the store's
([ADR 0020](./adr/0020-stores-and-slices.md)). `authn` and `party-management`
share the `auth` store, which is why they are permanently co-deployed; the
register of stores is in [\_shared/planes.md](./_shared/planes.md).

**Business domains** (`packages/business/ts/*`, pure — entities + use-cases):

- `business-ts-product-configuration-management` — `ProductSpecification`,
  `ProductOffering` (with its lifecycle, publish and unpublish use cases),
  `ProductOfferingPrice`, and the characteristics a specification version
  declares with each offering's values for them
  ([ADR 0014](adr/0014-entity-specifications-and-the-characteristic-dictionary.md)).
  **Tenant plane.**
- `business-ts-catalog-reference` — `ProductBrand`, `ProductCategory` (a tree,
  [ADR 0062](adr/0062-categories-form-a-tree.md)) and `DictionaryTerm`.
  **Platform plane.**
- `business-ts-marketplace-catalog` and `-marketplace-vendor` — the
  storefront's projections, `PublishedOffering` and `PublishedVendor`.
  **Platform plane.**
- `business-ts-party-management` — `Organization` (the tenant), `Individual`,
  `PartyRole`. **Control plane.**
- `business-ts-access-management` — `Membership`, `Role`, `Entitlement`.
  **Control plane.**
- `business-ts-stock-management` — `StockItem`, `StockMovement`, `Reservation`.
  **Tenant plane.**
- `business-ts-order-management` — `CheckoutGroup`, `ProductOrder`.
  `business-ts-payment-management` — `Payment`, `PaymentAllocation`, `Refund`.
  **Platform plane.**
- `business-ts-settlement-management` — `Agreement`, `CommissionEntry`,
  `SettlementRun`, `VendorPayout`. **Control plane.**
- `business-ts-sales-management` — `SalesChannel`.
  `business-ts-shipping-order-management` — `ShippingOrder`. **Tenant plane.**
- `business-ts-configuration` — `Configuration`. **Control plane.**
- The `-contracts` packages (`catalog`, `order`, `party`, `payment`, `flow`),
  `tax-policy`, `authz-grants`, `common`, `object-storage` and `i18n` are `business:policy`: the
  shared language a domain expresses itself in, never a domain.
  `sales-vocabulary` is `business:vocabulary`, one rung below: units, scales,
  tenders and `lineTotal`, which a contract may import too (ADR 0082). `tax-policy`
  holds the regimes, the buyer's id types and the one IVA function the checkout
  states every order's tax with (ADR 0078 §6).
- `business-ts-authn` — `UserIdentity` (carrying the `role` aspect),
  `EntityIdentifier`, `UserDevice`; `resolveSession`, `registerUser` and the OIDC
  callback UCs over `AccountRepositoryTag`/`IdentityProviderTag`. There is no
  `PasswordHasherTag` — auth-service holds no credential
  ([ADR 0016](adr/0016-zitadel-authenticates-r10c-authorizes.md)).
- `@entifix/authz` — the authorization policy: `Permission`/`Role`,
  `ROLE_PERMISSIONS`, the pure `can()` check and the `PolicyDecisionTag` port
  (see [Authorization](#authorization-role-aspects--permissions)).
- `business-ts-common` — shared domain primitives.

**Entity framework** (`@entifix/*`, installed from the registry — source in [r10c-technologies/entifix](https://github.com/r10c-technologies/entifix)):

- `@entifix/core` — decorators, metadata, links, types, (de)serializer,
  configuration store, and the **RSQL query codec** (`src/rsql/`).
- `@entifix/business` — repository/resolver contracts + use-case factories,
  plus the framework-free `SessionStoreTag`/`TokenServiceTag` contracts (see
  [Auth: sessions + tokens](#auth-sessions--tokens)).
- `@entifix/rest` — HTTP `EntityRepository` adapter (web).
- `@entifix/mongo` — MongoDB `EntityRepository` adapter (backend), plus
  the `TenantDatabaseResolver` adapter that gives each organization its own
  database off the shared client (see [Tenancy](#tenancy-resolving-the-organizations-storage)).
- `@entifix/sql` — PostgreSQL `EntityRepository` adapter (backend) over
  `effect/sql`. An accessor's `alias` **is** its column, so a scalar entity's
  serialized form already is a table row; the filter translator emits only
  parameterized fragments and validates every identifier against the entity's
  `filterable`/`sortable` allowlist before interpolation.
- `@entifix/transactions` — the unit of work, the outbox and inbox contracts,
  the flow-engine port and the breaker, bulkhead and retry-budget mechanisms
  (framework-free). `@entifix/workflow` is the durable flow engine over it.
  `@entifix/redis` (`SessionStoreTag`'s Redis adapter and the one-time token
  store) and `@entifix/amqp` (the event bus) are its transport adapters.
- `@entifix/jwt` — `TokenServiceTag`'s jose-backed **RS256** adapter
  (`TOKEN_ALGORITHM`; sign/verify short-lived access tokens). `verifyAccessToken`
  pins `algorithms: ['RS256']`, which is the security boundary: jose otherwise
  trusts the token's own `alg` header and the openly-served public key would pass
  as an HMAC secret.
- `@entifix/react-controls` / `@entifix/react-integration` — UI primitives +
  Effect-aware hooks. `@entifix/style` — design tokens.
- `@entifix/testing-unit` — doubles, driver fakes and port contract suites for
  unit specs. `@entifix/testing-e2e` — the e2e layer: the `E2E_PROFILE`
  (`mock` | `live`) seam, a mock backend built from the production query
  pipeline, and the Playwright/Vitest presets. Both are test-only and private.

**Delivery** (`packages/implementation/*`, `packages/shells/*`):

- `packages/implementation/<key>/<tech>` holds **cells** — one domain, or one
  store, written in one technology, depending only on entities, use cases and
  ports ([ADR 0060](adr/0060-the-implementation-layer-cells.md)). Domain-keyed
  cells are `http` (a domain's routes, as descriptors) and `next` (a domain's
  screens; the storefront's reads are `marketplace-catalog/next`,
  `marketplace-vendor/next` and `catalog-reference/next`, which name no
  transport — `shells-next-marketplace` binds REST and runs them); store-keyed
  cells are `mongo`, `sql` and `redis` (`order/mongo`, `stock/mongo`,
  `configuration/sql`, `session/redis` and the rest).
- The Next shells — `shells-next-marketplace`, `-marketplace-admin`, `-auth`,
  `-system-management` (`scope:shared`, so a second host can mount it with no
  moves), `-stock`, `-order`, `-sales`, `-settlement` and `-fulfilment`, and `i18n-catalog` — with
  `@entifix/next-shell` and `@entifix/next-i18n`: Next pages + client adapters.
- The Effect shells (`packages/shells/effect/*`) — `shells-effect-service` is
  the fleet base on `@entifix/service-shell`, and each slice has its own
  (`-auth`, `-config`, `-marketplace`, `-marketplace-admin`, `-stock`, `-order`,
  `-payment`, `-settlement`, `-sales`, `-fulfilment`, `-transaction`,
  `-realtime`), plus `-flow-catalog` for the flow snapshot
  ([ADR 0064](adr/0064-failures-reach-the-slice-shell.md)).

**A host keeps composition, and that includes the proxy mounts.** A shell
contributes its pages, its adapters, its nav fragment and its search sources; the
host concatenates them, owns the route files and the workspace `TabRegistry`, and
mounts the same-origin proxies that `rewriteServiceDomains` keeps a real backend
address out of the browser through. Two of those mounts are worth naming.
back-office-app's catalog is **two backends** — `ProductSpecification` from
marketplace-admin-service through `/api/admin`, `ProductBrand` and
`ProductCategory` from marketplace-service through `/api/marketplace`
(`marketplace-service-domain` in config-service) — because ADR 0022 moved the
platform vocabulary into `catalog-reference`; composing both from one domain key
is what left those two pages requesting routes that no longer existed, invisibly,
because the e2e fixture stubbed the same wrong address. And the system-management
proxy is mounted at **`/api/system`, never `/api/config`**, which is already the
config _fetch_ route. Both domain shells build on `@entifix/next-shell`, and the
reverse cannot happen: `@entifix/next-shell` is a published package that may
import **no** shell — which is why nav and search sources are contributed rather than
imported, and why the permission-annotated vocabulary
(`GuardedNavItem`/`GuardedNavSection`) lives in `@entifix/authz`, the only
layer a shell and an app both reach.

**Apps** — frontends `marketplace-app` (`:3000`, the public storefront) and
`back-office-app` (`:3001`, which mounts the domain shells — marketplace-admin,
auth, system management, stock, order, sales, settlement and fulfilment — so the
catalog, system management, user administration, the account surface and every
vendor worklist share one origin); twelve backends, one per slice
(`marketplace-service`, `marketplace-admin-service`, `auth-service`,
`transaction-service`, `order-service`, `payment-service`, `settlement-service`,
`stock-service`, `sales-service`, `fulfilment-service`, `config-service` and
`realtime-service`, ports in [_shared/ports.md](_shared/ports.md)); the edge
that owns the `300N` origins; plus `*-e2e` projects and `fleet-e2e`.
**marketplace-service** owns the `published-catalog`, `published-vendor` and
`order-signals` projections and the `catalog-reference` vocabulary, and serves the projection
read-only and the vocabulary to the operator who authors it —
a public read path that never opens a tenant connection. The storefront reads
both of them over REST from its own server components — resolving the address
from config-service directly, with no proxy, because there is no browser in that
path to hide an address from
([ADR 0051](adr/0051-the-storefront-reads-the-projection.md)).

**Utils** — `utils-ts-{array,date,fleet,object,type}` and `utils-react-ui`.

For Nx specifics, file layout, commands, and conventions see
[DEVELOPING.md](./DEVELOPING.md). For the client side (design system + workspace
tabs) see [FRONTEND.md](./FRONTEND.md).
