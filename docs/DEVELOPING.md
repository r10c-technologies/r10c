# Developing (workspace, conventions, testing)

How the repo is wired (Nx + pnpm), how to run and test it, and the conventions a
change must follow. Architecture is in [ARCHITECTURE.md](./ARCHITECTURE.md); the
entity framework in [ENTIFIX.md](./ENTIFIX.md); the client side in
[FRONTEND.md](./FRONTEND.md).

## File structure

```
apps/
  <domain>-app/            Next.js frontend (App Router, React 19, Tailwind)
  <domain>-service/        Effect-native backend (effect/http), one per slice —
                           marketplace, marketplace-admin, auth, transaction, order,
                           payment, settlement, stock, sales, fulfilment, realtime
  config-service/          Postgres-backed configuration service
  *-e2e/                   Playwright (Next apps) / Vitest (services)
  fleet-e2e/               the live pass across the whole fleet (no mock half)
packages/
  business/ts/<domain>/     pure entities + use-cases (no framework)
  implementation/<key>/<tech>   cells: http, next (by domain); mongo, sql, redis (by store)
  shells/next/<shell>/      Next pages + client adapters
  shells/effect/<slice>/    a slice's cells, consumers and sweeps on the fleet base
  utils/ts/{array,date,fleet,object,type}   generic helpers
  utils/react/ui            React UI helpers shared by the shells
  testing/*                 fixtures and cell doubles (type:testing)
.entifix/                   this checkout's own entifix clone (gitignored, after entifix:checkout)
infra/local/                minikube platform (MongoDB, Redis, Postgres, Zitadel, otel-lgtm)
infra/gcp/                  the cloud, in OpenTofu — declared, applied from MVP-7 (ADR 0083)
infra/cluster/              what runs in the cluster: platform, rendered fleet, edge, vendored operators
tools/docker/               the two Dockerfiles every service and Next app builds its image from
docs/                       this documentation
nx.json  tsconfig.base.json  pnpm-workspace.yaml  package.json (root)
```

The framework is not in this tree. `@entifix/*` is installed from the registry
at the one version the `catalog:` in `pnpm-workspace.yaml` pins, and its source
lives in [r10c-technologies/entifix](https://github.com/r10c-technologies/entifix)
([ADR 0059](adr/0059-entifix-leaves-the-repo.md)). To work on both at once, see
[Working on entifix from r10c](#working-on-entifix-from-r10c).

### Workspace resolution: the `@r10c/source` condition

`tsconfig.base.json` sets `customConditions: ['@r10c/source']`, and every library's
`package.json` `exports` maps `.` → `@r10c/source: ./src/index.ts` (plus the built
`dist` for external consumers). So **inside the workspace, imports resolve to each
package's `src/index.ts`** — no rebuild needed between dependent libraries during
dev/typecheck. When you add a library, mirror this `exports` shape or cross-package
imports won't resolve in dev.

Declaring the condition is not the same as consuming it: TypeScript, Vitest
and the service webpack all opt in, the Next apps cannot (they resolve
`dist`, kept fresh by a watcher — see
[Library edits](#library-edits-reload-everywhere-two-mechanisms)).

Type declarations come from the inferred `@nx/js/typescript` `build`/`typecheck`
targets driven by each project's `tsconfig.lib.json` (composite project
references; root `tsconfig.json` lists every member — keep it updated, or run
`pnpm nx sync`). **Every** library builds with `@nx/js:swc` — React libraries
included, compiled per-file and never bundled (see
[How a library is built](#how-a-library-is-built)); services use webpack and the
Next apps use `next build`.

## Common commands

The full command reference (dev, build, typecheck, lint, test, e2e, affected, graph)
is the single source in [_shared/commands.md](_shared/commands.md) — the same block
`CLAUDE.md` imports. The essentials:

```sh
pnpm nx run <artifact>:dev            # unified dev convention for every app/service
pnpm nx build|typecheck|lint|test <project>
pnpm nx affected -t lint,build,test   # what pre-commit runs against origin/main
pnpm nx run-many -t test --coverage   # the 100% gate on every packages/* project
pnpm nx show projects | graph         # explore the workspace
```

## Dev targets & dependency orchestration

- Backend `dev` targets are `continuous` (`@nx/js:node`) and `dependsOn`:
  - `free-ports` — runs `tools/free-ports.sh <port>`, clearing a leftover
    listener from a previous run (an nx task SIGKILLed, a closed terminal that
    orphaned `next dev`) before this one binds. Every app and service has it, so
    each clears only its own port. It kills a process **only** when that process
    runs from inside this repo (its cwd or command line is under the repo root);
    anything else — your other project on `:3000`, a system daemon — is reported
    and the target fails instead, since it is not ours to kill. Override with
    `R10C_FREE_PORTS=force`. `pnpm run dev-ports:free` sweeps every fleet port at
    once.
  - `build`
  - `ensure-infra` — runs `infra/local/ensure.sh`, the self-heal ladder: it
    starts a stopped minikube, applies missing manifests, waits out a rollout,
    and restarts a wedged pod once. Healthy costs ~0.1s, so running it 3-4×
    per boot is free. It heals nothing destructive — no data is deleted and the
    cluster is never recreated; it exits naming `reset.sh` for those.
  - the Mongo services additionally depend on `@r10c/config-service:dev` (their
    config source), started as an Nx continuous dependency.
- An inferred `serve` target still exists on the webpack apps (from the
  `@nx/webpack` plugin) but `dev` is the canonical one used everywhere.

### The edge owns 3000 and 3001

The browser never reaches Next directly
([ADR 0072](adr/0072-the-realtime-slice-flow-status-and-the-edge.md)): a
server-sent stream cannot cross a Next route handler, so a local Envoy owns the
origins and Next moves to the origin + 200. Each frontend's `dev` depends on
`@r10c/edge:serve`, which runs `tools/edge/serve.sh`:

- **A container, pinned by digest.** Envoy publishes Linux builds only, and
  Docker is already required by minikube's driver. The digest in `serve.sh` is
  the checksum, and `@r10c/docs-check` fails an image without one.
- **`host.docker.internal`** is how the container reaches Next on `320N` and
  realtime-service on `3191`; `--add-host=…:host-gateway` makes the same name
  work on a Linux runner.
- **The Host header is preserved**, so Next, the auth proxy and the session
  cookie all see `localhost:300N` — the origin the browser named.
- **WebSocket upgrades are on**: Turbopack's HMR socket is one, and without it
  the dev client reloads in a loop.
- **Every timeout is chosen.** The stream route and the Next route have no
  request timeout (Envoy's default is 15 s, which a cold compile exceeds), and
  every idle timeout is 45 s, over twice the push heartbeat.
- **The access log never writes a query string**, on any route: the stream URL
  carries flow capabilities.

**One container, shared by every fleet.** `serve.sh` starts it detached only
when it is missing or stale (another image, or another `envoy.yaml`, recorded
as a label), and otherwise just follows its log. Both frontends' `dev` depend on
it, and nx ends a whole run when one continuous task exits, so a serve that
replaced or stopped the container would tear down the _other_ terminal's fleet.
Ctrl-C therefore leaves the edge running. An app's `free-ports` frees its `320N`
only, so restarting one app never kills the edge. `free-ports` on `3000`/`3001` — `@r10c/edge:free-ports`, or a bare
`pnpm run dev-ports:free` — removes the container by name first, because the
process holding a published port is Docker's own and would otherwise be refused
as foreign.

The route table is `tools/edge/src/routes.ts`. `pnpm nx run @r10c/edge:generate`
renders it into `tools/edge/envoy.yaml` and the cluster's Envoy Gateway
manifests under `infra/cluster/edge/`, which nothing applies yet and CI
renders and validates with the rest of `infra/cluster/`
([its README](../infra/cluster/README.md)); a hand-edit to either fails
`@r10c/docs-check`. Both Playwright configs start the edge beside `next start`
(reusing a running one) and probe through it, so an e2e run exercises the same path the browser takes.

### Library edits reload everywhere (two mechanisms)

Edit anything under `packages/**/src` while an app or service is running and the
change reaches the browser (or the restarted service) on its own — nothing to run
by hand. The two sides get there differently:

- **Services** — the service webpack sets
  `resolve.conditionNames: ['@r10c/source', …]`, so it bundles library
  **source**; `@nx/js:node` watches the project _and its dependencies_ and
  rebuilds + restarts (~5s).
- **Frontends** — the Next apps resolve `@r10c/source` → `import` → **`dist`**, and
  `tools/watch-libs.sh` keeps `dist` in step with `src`: it rebuilds the changed
  library (~3s for a small one, ~5s for `@entifix/next-shell`) and Turbopack then
  hot-reloads the app. It is the root `watch-libs` target, a `dependsOn` of every
  app's `dev`, so it starts with the app and dies with it.

**Why the apps do not consume source** (asked and answered in
[#34](https://github.com/r10c-technologies/r10c/issues/34) — don't reopen it without
new facts): Next 16's `turbopack` config accepts only `resolveAlias` /
`resolveExtensions`, with no `conditionNames` knob; and Next's swc enables decorators
**only** when tsconfig sets `experimentalDecorators`, i.e. the _legacy_ emit, while
the entity framework uses stage-3 decorators writing to `Symbol.metadata`. Feeding
`@entifix/react-controls` or `@entifix/authz` source through Turbopack therefore
either fails to parse or yields entities with no metadata. `withNx` cannot help
either: it derives `transpilePackages` from `tsconfig.base.json` `paths`, and this
workspace has none.

**One watcher, not one per app.** `watch-libs` lives on the **root** project and is
watched via `--projects '*,!tag:layer:app'` (every library; apps and services
excluded). Every app's `dev` depends on that same task, so Nx's task graph collapses
it to a single process — wiring the per-project `watch-deps` Nx infers instead would
give `back-office-app:dev` two watchers (it chains `auth-service:dev` and
`marketplace-admin-service:dev`) racing to
build the same shared library on one keystroke. The watcher does not chase its own
output: the Nx daemon's file watcher honours `.gitignore`, and `dist` is ignored.

Two rough edges worth knowing. A rebuild is swc emit **plus** a `tsc` declaration
pass — `@nx/js:swc` always runs it in a TS solution setup — which is most of those
seconds. And a save landing while Turbopack is mid-read can serve a torn module;
the next save clears it.

⚠️ **A declaration error fails the build, and a watched rebuild prints it.** No
library sets `skipTypeCheck`, and `@r10c/conventions` fails the build if one does
([below](#the-declaration-pass-reports-its-errors)). A library whose
`tsconfig.lib.json` overrides `lib` and drops what the base provides
(`decorators`/`esnext.decorators`, which `Symbol.metadata` in `@entifix/core`
needs) or omits `dom` now fails where it is, instead of building green with zero
`.d.ts`. When overriding `lib`, extend the base list rather than replacing it.
`@entifix/style` needs no rebuild at all: it has no build target, its CSS
subpaths are consumed straight from `src`.

### A dev server that reloads itself

Batch 0 measured the back office under `next dev` loading **147 times in 12
seconds** in a headless browser, with no source edit between loads (#553).
It was seen once more on 2026-11-15 (99 loads), on the first signed-in load
after a fleet start, and not again in two cold starts and eight probes since —
so treat it as intermittent, not fixed. What was measured about it:

- Next 16 writes every browser console line to `.next/dev/logs/next-development.log`
  (`experimental.mcpServer` defaults to on). Appending to that file while a page
  is open triggers **no** rebuild, and the file is gitignored, which Tailwind's
  detection honours — so the log is not shown to be the trigger.
- Restarting `next dev` ended the loop each time it appeared.

**The rule that came out of it: Tailwind scans exactly what an app states.**
Both apps import `tailwindcss` with `source(none)` and list every source on an
`@source` line — the app's own `src` (`@source '..'`), each shell it mounts and
the entifix `dist` it renders. Automatic detection walks the whole app
directory, `.next` included, which makes a build input of whatever lands there.
`@r10c/docs-check` fails a `global.css` without `source(none)`, without its own
source, or missing a shell the app's `package.json` depends on.

**The guard.** `pnpm nx run @r10c/source:dev-reload-check` signs in as Alan
through the hosted login, opens `/es/home` on the running fleet and fails unless
the page loads exactly once in 12 seconds. Run it before a live pass against
`next dev`; if it fails, restart the app's `dev` and record what was running in
#553.

### Working on entifix from r10c

entifix is installed from the registry, so `watch-libs` never sees it. To change
it while r10c runs, this checkout keeps **its own** entifix clone and syncs it
over the release. The kit is entifix's own `@entifix/swap` (its README is the
contract; entifix ADR 0036 is why a change is proven here before it is released):

```sh
pnpm run entifix:checkout   # clone entifix into .entifix/ (gitignored) + install
pnpm run entifix:local      # build, copy over the release, rebuild on every save
pnpm run entifix:status     # the release, or what is synced and from which commit
pnpm run entifix:registry   # put the release back (a few seconds)
```

`entifix:local` runs entifix's own `dev-sync` from the clone: it builds every
entifix package, then rebuilds each one you save in `.entifix/` and copies what it
publishes over the release under `node_modules/.pnpm`, file by file. Nothing in
this repository's manifests or lockfile changes.

- **A Next dev server serves the change by itself**, about six seconds after the
  save (measured on marketplace-app, twice in a row, no restart).
- **A running service is restarted for you**, about nine seconds after the save
  (measured on config-service with `@entifix/service-shell`). `@nx/js:node`
  restarts a service only on the Nx daemon's file events, and the daemon ignores
  `node_modules`, so `entifix:local` also polls the synced versions: it
  touches the `package.json` of every service that runs a changed package —
  following entifix's own dependencies, so a `core` change restarts every service
  — which fires the restart and changes no content. `entifix:registry` does the
  same when it puts the release back. Each copy's version becomes `<release>-dev.<timestamp>` and
  carries an `entifixDevSync` marker naming the entifix commit. Open
  `r10c.code-workspace` to edit and commit both repositories from one window.

- **One clone per checkout.** Every consumer — this repository, each of its
  worktrees, another entifix project — has its own `.entifix/` on its own branch,
  so two of them can change entifix at once. An entifix branch one needs from
  another is pushed and fetched like any other.
- **A commit is refused while any marker is present** — `entifix-swap guard`
  in `.husky/pre-commit`. CI installs the pinned release, so code that works only
  against the synced build fails there. `ENTIFIX_DEV_SYNC_OK=1 git commit …` lets
  one through on purpose, for a branch that already knows it waits on an entifix
  release.
- **The task cache knows.** Nx keys an installed package on its lockfile version,
  which a sync leaves alone, so `nx.json`'s `sharedGlobals` carries
  `entifix-swap fingerprint` as a runtime input: empty on the release
  (every hash unchanged), a new digest after each sync (a miss), empty again after
  `entifix:registry` (the old hits return).
- ⚠️ **Not `pnpm install --force`** to go back: with manifests and lockfile
  unchanged, pnpm 11's optimistic repeat install answers "Already up to date" and
  leaves every synced copy in place. `entifix:registry` deletes the synced entries
  and reinstalls without that shortcut.
- **A new entifix dependency stops the sync.** A copy cannot install anything:
  release entifix, bump the catalog, `pnpm install`.
- **After a catalog bump the previous release lingers, harmlessly.** pnpm keeps
  orphaned store entries for `modulesCacheMaxAge` (seven days). Since entifix
  0.3.0 the sync writes only the entries pnpm's lockfile says are linked, so it
  neither touches nor stops on them
  ([entifix#31](https://github.com/r10c-technologies/entifix/issues/31)).
- **Never a `link:` or `file:` specifier.** A linked package resolves `effect`
  from entifix's own `node_modules`, and two copies of Effect break
  `Context.Service` identity without an error.

Each app's `dev` also depends on the inferred `build-deps`, so `dist` is correct at
boot — otherwise the first page load silently serves whatever the last build left
behind. When no app is running, build the one library you edited:
`pnpm nx build <lib>`.

**Service `build` targets declare `dependsOn: []`.** The inferred default is
`^build`, and it is both useless here (the bundle inlines library source) and
actively harmful: `@nx/js:node` force-enables `runBuildTargetDependencies` for
any `nx:run-commands` build target (it needs the build event the CLI emits —
see `@nx/js/src/executors/node/node.impl`), so every rebuild forked
`nx run <service>:build`, re-entered `@entifix/service-shell:build` already
running in the parent chain, and Nx killed it with
`Recursive task invocation detected` → `Build failed, waiting for changes to
restart…`. The service stayed dead until the next save. Cache correctness does
not depend on `^build`: `^production` is already in the target's `inputs`, so a
library source change still invalidates the service build.

## Local infrastructure

`infra/local` is a minikube platform (MongoDB, Redis, PostgreSQL, `otel-lgtm`,
and opt-in Zitadel) as per-platform kustomize folders. Secrets are never
committed: a `secretGenerator` reads a git-ignored `.env` (committed
`.env.example` holds LOCAL DEV ONLY defaults). You should not have to bring it
up by hand:

```sh
pnpm run back-office:dev        # heals whatever rung is broken, then runs the app
pnpm run back-office:dev:reset  # recreate the datastores first (WIPES local data)
pnpm run dev-infra:doctor       # read-only ladder view + the command that fixes it
pnpm run dev-infra:map          # what each running service is wired to, vs. what
                                # tools/slices/ declares (add --check to fail on drift)
```

`dev-infra:map` is doctor's sibling for the _fleet_ rather than the
infrastructure: read-only, and a service that is not running is a `SKIP`. It
walks each `GET /api/$service` with the service token and diffs the answers
against the register. `--check` exits non-zero when something **observed** is
not **declared**; the reverse is printed as an advisory, because a fleet that
has just booted has emitted nothing yet
([ADR 0031](adr/0031-a-service-describes-its-own-wiring.md)).

Reset is the answer to **bad data**, which `ensure-infra` deliberately will not
touch: it deletes the namespace, the PVs _and_ the hostPaths (a plain
`teardown.sh` leaves those, which is why a "reset" used to change nothing), so
config-service re-seeds its table and auth-service reconciles its seed
identities into an empty Mongo. `reset.sh --hard` also recreates the cluster —
the only fix for a cluster created without the `--ports` mapping, since that is
set at creation time.

**A rename is bad data.** Both seeds only write what is not already there —
config-service's rows are `INSERT … ON CONFLICT DO NOTHING`, and a collection
seed inserts only when the collection is empty — so a machine that booted before
a rename keeps every old value _and_ gains the new one, with nothing to signal
the mismatch. ADR 0022 is the worked example: `Product` became
`ProductSpecification`, so `tenant_<id>` ends up holding both `product-specification`
and a stale `product`, plus `product-brand`/`product-category` collections whose
entities moved to the `marketplace` database entirely. A corrected seed _value_
behaves the same way — the row is already there, so the fix never lands. Neither
is a code change; both are `dev:reset`, and a fresh machine needs nothing.

**Three sample stores are seeded, from one list** (#676). `SEEDED_VENDORS` in
`@r10c/utils-ts-fleet` names them, one per vertical the MVP is shown in, and
every seeding service reads it, so auth, the catalog, stock, sales and
settlement cannot disagree about who exists:

| Store (organization id)                          | Run by                           | Regime           | Sells                                                                           |
| ------------------------------------------------ | -------------------------------- | ---------------- | ------------------------------------------------------------------------------- |
| Ferretería El Martillo (`hardware-store`)        | Alan, `alan@example.com`         | `general`        | cable by the metre, screws per hundred, nails by the pound; takes payment links |
| Accesorios Punto Cel (`phone-accessories-store`) | Margaret, `margaret@example.com` | `small-taxpayer` | cases, glass and chargers by the piece, each fitted to phone models             |
| Peletería La Horma (`shoemaking-supplies-store`) | Hedy, `hedy@example.com`         | `simplified`     | faux leather by the yard, soles by the pair, contact cement by the litre        |

Every seeded account's password is `Password123!`. Alan is also a member of the
phone store, not by default, so the organization switcher has somewhere to go.
**Katherine** (`katherine@example.com`, `user-7`) is the demo's buyer: the
`buyer` role and no membership, signing in at the storefront like any buyer
(ADR 0093). Her name, party and NIT are `DEMO_BUYER` in `@r10c/utils-ts-fleet`,
which each store's sample customer sheet also reads, so the customer she is
in every store is the one she links to.
Each store's catalog is a hand-written list in
`packages/utils/ts/fleet/src/sample-stores/`, with invented names and brands
(ADR 0025) and **illustrative** prices in quetzales; the stores are flagged
`sampleStore`, which the storefront states beside their products. Each product
has one picture, an SVG drawn from the same data by
`pnpm nx run @r10c/sample-media:generate` and committed into both apps'
`public/samples/`. Each store's catalog and stock ids carry its own `idPrefix`
(`ph-product-offering-3`): the published catalog is one platform projection
keyed by offering id, and two stores seeded with the same ids would overwrite
each other's publications.

**Each slice seeds its own stores, and only its own.** config-service writes the
`configuration` rows, auth-service the identities and tenancy,
marketplace-service the platform-plane vocabulary, marketplace-admin-service
each seeded vendor's catalog into its `tenant_<id>`, stock-service the stock positions into
`stock_<id>`, sales-service each vendor's selling channels into
`sales_<id>` — without which the till has nothing to sell _through_ and refuses
the sale — and settlement-service each vendor's `Agreement` into the
control-plane `settlement` database, without which every sale completes and the
commission ledger stays empty with only an error log to say why. The catalog-and-stock pair is the one worth stating: `catalog` and `stock`
are the same plane and the same partitioning but different stores with different
writing slices, so seeding stock from marketplace-admin-service — where the
offering ids it hangs off already are — is the one-writer violation
`@r10c/slices` exists to catch. The ids cross the boundary as **plain ids**,
which is the normal shape here, and a dangling one is a display gap rather than
a corrupt record.

⚠️ **A stock seed writes the ledger, not just the fold.** `StockItem.onHand` is
a fold of `StockMovement` rows, so seeding a total with no movements behind it
produces the one state the reconciliation ADR 0010 requires can never reproduce
— and reconciliation is how a bad `$inc` is ever found.

One trap worth knowing: with the docker driver a published NodePort keeps
accepting TCP after the pod behind it is gone, so "the port answers" is not a
health check. The ladder pairs every probe with deployment readiness.
Manifests by hand are still `infra/local/apply.sh` (Zitadel only with
`INFRA_INCLUDE_ZITADEL=1`); see [infra/local/README.md](../infra/local/README.md).

NodePorts follow `30000 + canonical port`: Mongo `30017`, Redis `30379`,
Postgres `30432`, Zitadel console `30080`. **`otel-lgtm`** (the local
OpenTelemetry backend — Collector + Loki + Grafana + Tempo + Prometheus) exposes
Grafana at `30000` and OTLP at `30317`/`30318`. Host-run `dev` services export
telemetry straight to `http://127.0.0.1:30318`; open Grafana at
`http://localhost:30000` (anonymous admin) to see logs, traces, and the
provisioned **r10c — Bus & Outbox** dashboard — bus publish/consume counters,
outbox depth · age · quarantine per tenant database, and transactions by state.
It is a committed file under `infra/local/otel-lgtm/dashboards/`, re-provisioned
at every pod boot, so a UI edit is neither the way to change it nor something
that survives; `pnpm nx test @r10c/docs-check` fails when its PromQL and the
metric declarations disagree in either direction.

## The cloud environment

The fleet's cloud home is GCP, brought up for a demo and taken down after
([ADR 0083](adr/0083-the-fleet-runs-on-gcp-on-demand.md)). It is still a lab:
seed and demo data only, reset the way the local one is. Three directories
hold it, and one command each brings it up and takes it down:

| What                                                                                        | Where                                          | Applied by                                                |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| The cloud: network, cluster, Cloud SQL, Atlas, registry, secret containers, receipts bucket | [`infra/gcp/`](../infra/gcp/README.md)         | `tofu apply`, by a person, once and on every change to it |
| What runs in the cluster                                                                    | [`infra/cluster/`](../infra/cluster/README.md) | the up command                                            |
| The up and down commands                                                                    | `tools/infra` (`tools/infra.mjs`)              | `pnpm run infra:up` / `infra:down`                        |

**Nothing has been applied yet.** The first apply is MVP-7 (#702); until then
every command below is exercised with `--dry-run`, or against minikube with
`--target lab`.

### Bootstrap, once

1. **A project with billing**, and a bucket for OpenTofu's state in it:
   `gcloud projects create <project>`, link billing, then
   `gcloud storage buckets create gs://<project>-tofu --location=us-central1`.
2. **An Atlas organization and an API key** for it, exported as
   `MONGODB_ATLAS_PUBLIC_KEY` and `MONGODB_ATLAS_PRIVATE_KEY`, plus
   `atlas auth login` for the up command's database users.
3. **The cloud**: `tofu -chdir=infra/gcp init -backend-config=bucket=<project>-tofu`,
   then `tofu -chdir=infra/gcp apply` with `project_id`, `atlas_org_id` and
   `domain` set (a `terraform.tfvars` there is gitignored). Add your address
   to `control_plane_authorized_cidrs`, or kubectl cannot reach the cluster.
4. **DNS**: `A` records for `shop.`, `office.` and `id.` under the domain,
   each pointing at `tofu output edge_address`. Let's Encrypt validates over
   them, so the first up's certificate waits on them.
5. **The three secrets a person supplies**, each a JSON object added with
   `gcloud secrets versions add r10c-<name> --data-file=-`:
   - `grafana-cloud` — `{"endpoint", "instanceId", "token"}` from the stack's
     OTLP page;
   - `smtp` — `{"host", "port", "user", "password", "from", "tls"}`, the mail
     provider (#692; GCP blocks port 25, so 587 with `"tls": true`, which
     upgrades with STARTTLS and refuses to send if it cannot). The up command
     writes it into order-service's `smtp` rows and re-states it to Zitadel on
     every run, so a rotated password reaches both. No provider's name is
     written in this repository (ADR 0025);
   - `posthog` — `{"key", "host"}`, or `{}` to leave analytics off.

   Every other secret is minted by the first up and never rotated by it.

   Payment receipts need nothing from you: the bucket is `tofu output
evidence_bucket`, the up command seeds it into order-service's
   `payment-evidence` rows, and order-service reaches it as its own
   Kubernetes account through Workload Identity — no key exists to supply
   (ADR 0081 §8, #692). A `--target lab` rehearsal has no bucket and keeps
   receipts in the pod's `/tmp`, gone with it.

6. **The documentation sites** (#686), which need no up and no down. Cloud
   Run scales them to zero.
   - Set `docs_hosts` and `docs_readers` in the same `terraform.tfvars`. The
     defaults are placeholders under `.example`.
   - Add the DNS records `tofu output docs_dns_records` names.
   - On each repository, set three Actions variables from the outputs:
     `DOCS_GCP_PROJECT`, `DOCS_GCP_WIF_PROVIDER` and `DOCS_GCP_DEPLOY_SA`.
   - The next push to `main` deploys the site, and until then
     `docs_deploy.yml` skips its deploy.
   - r10c's site answers only the readers, through IAP. IAP without a load
     balancer needs the project to sit in a Google Cloud organization
     (ADR 0083 §3).

### Up, smoke test, down

```sh
pnpm run infra:up -- --target gcp --dry-run   # every step, printed, none run
pnpm run infra:up -- --target gcp --nodes 2   # ~20 min the first time
pnpm run infra:down -- --target gcp           # a few minutes
```

Up starts Cloud SQL and the node pool, mints missing secrets, sets the
database users, builds every image for `linux/amd64` and pushes it tagged with
the commit (`-dirty` when the tree is), then applies the cluster in stages —
CRDs, operators, the platform, the identity provider and its seed, the fleet,
the edge — waiting on each one's readiness. It ends with the **smoke test**,
through the edge only: the storefront's `/es` answers `200`, the back office `200` or a
redirect to sign in, Zitadel's discovery document and the hosted login `200`,
the realtime stream `401` without a session or capability (so the route reaches
realtime-service rather than Next), and plain HTTP `301`. Last, it sends twice the
edge's per-minute limit at the sign-in start and fails if none is answered
`429` (#837): one request after another lets the bucket refill, so it proves
the limit is on, and the dev fleet's `edge-limits` spec holds the count. Only the gateway can show the edge's
limits: it answers its public names alone, so the cluster live pass, which
reaches the services through port-forwards, leaves `src/edge/` out. Up is
idempotent: it is also how a half-finished up resumes and how a new commit is
rolled out.

Down deletes the Gateway — its load balancer is what bills while idle, and the
address stays reserved — turns the pool's autoscaling off, resizes it to zero
and stops Cloud SQL. Every disk, database, secret and image stays.

**Down counts, and the next up checks the count** (#705). Before it stops
anything, down runs one pod in the cluster that counts the documents in every
Mongo collection, the rows in every `configuration` and `workflow` table, each
Redis key with when it expires, and the broker's durable queues, plus the
receipt bucket's objects from your machine. It saves the result to
`infra/.overlay/<target>/census.json`. The last step of the next up counts again and
**fails** if anything is missing: a database, a collection, a table or a
queue gone, a count lower, or a Redis key gone before it was due to expire.
A key that expired while the fleet was down is not a loss. The pod reads its
connection strings from a Secret that up applies over stdin and deletes
afterwards, and the census holds only counts and hashed key names. A down on a
fleet that is already down keeps the census it has.

### Rolling back, resetting, rotating

- **Roll back**: check out the commit you want and run up. The registry keeps
  the two most recent images of each process.
- **Reset** (ADR 0083 §6): the demo is reset like the lab, deliberately and by
  hand, never by down: drop the Atlas databases and the `configuration`,
  `workflow` and `zitadel` databases, delete the `r10c` namespace and the
  `retained` volumes it leaves, then up. config-service seeds `ON CONFLICT DO
NOTHING`, so a changed seed reaches the cloud only this way.
- **Keep the demo's data** (#707). Three copies, none scripted. Cloud SQL takes a
  daily backup, keeps seven, and can restore to any point in the last week
  (`infra/gcp/sql.tf`). Atlas Flex takes its own daily snapshot, restored from
  the Atlas console. And the demo itself can always be put back: everything
  `demo:stage` stages, it stages through the fleet's own flows (ADR 0095), so
  after a reset or a restore that lost a moment, run
  `pnpm run infra:forward -- --target gcp` and, in another shell,
  `set -a; . infra/.overlay/gcp/e2e.env; set +a; pnpm run demo:stage`. It takes
  about twelve minutes, so stage the day before a demo, never on the day.
  The receipt bucket is not versioned, and no demo moment needs a file in it.
  Down's census is what tells you nothing was lost between demos.
- **Rotate a secret**: add a version in Secret Manager and run up. A value
  config-service already seeded (a crossing token, the signing key) changes
  only with a reset, for the reason above.

### What it costs

Read on 2026-11-20, rechecked on 2026-12-08 (the node price, Atlas Flex's $8–30 range and its $0.011 / h rate stand; the nodes' boot disks were missing). **Live** figures were read on the vendor's pricing page
that day; **list** figures are GCP list prices the pages would not render for,
recalled rather than read. The bill itself is read with `infra:cost`, below.

| Component                                      | While up                             | While down                             | Source          |
| ---------------------------------------------- | ------------------------------------ | -------------------------------------- | --------------- |
| 2 × `e2-standard-4` nodes                      | ≈ $0.27 / h                          | —                                      | list            |
| Their boot disks, 2 × 50 GB `pd-balanced`      | ≈ $0.014 / h                         | — (the pool is at zero)                | list            |
| Cloud SQL `db-g1-small`, 10 GB SSD             | ≈ $0.035 / h + disk                  | disk ≈ $1.70 / month, backups ≈ $0.50  | list            |
| Edge load balancer (forwarding rule)           | ≈ $0.025 / h                         | — (deleted)                            | list            |
| Edge address, reserved                         | in use                               | ≈ $7.30 / month unused                 | list            |
| Cloud NAT and its address                      | $0.0014 / VM / h + $0.005 / h        | ≈ $3.65–7.30 / month                   | live (NAT page) |
| Disks: RabbitMQ 2 GB, Redis 1 GB, Zitadel 1 GB | —                                    | ≈ $0.40 / month                        | list            |
| Artifact Registry, 2 versions × 14 images      | —                                    | ≈ $0.35 / month past the free 0.5 GB   | list            |
| Secret Manager, ~45 versions                   | —                                    | ≈ $2.30 / month past 6 free            | list            |
| GKE control plane                              | covered by the $74.40 monthly credit | covered                                | list            |
| Atlas Flex                                     | $0.011 / h, $8–30 / month            | $8 / month floor (Flex does not pause) | live            |
| Grafana Cloud, PostHog                         | free tiers                           | free tiers                             | live            |

So about **$0.35 an hour while up** and **about $25–30 a month while down**,
most of it the reserved addresses and Atlas's floor.

#### Reading the bill

```sh
pnpm run infra:cost -- --target gcp --days 7   # net cost per day, per service
```

`infra/gcp/billing.tf` declares the BigQuery dataset `billing_export` and a
budget on the billing account (`billing_account`, `monthly_budget_usd`; mails
at 50, 90 and 100 %). Turning the export on is the one step the API does not
offer: in the console, **Billing → Billing export → Standard usage cost →
Edit settings**, pick the project and `billing_export`. The export fills
within a day. `infra:cost` sums each day's charges net of credits (the GKE
credit arrives as one), so **the off-state cost is a day read whole**: run
down, wait a full UTC day, then `infra:cost -- --days 2`. Atlas bills outside
Google Cloud; its floor is on Atlas's own invoice.

The free tiers the telemetry is sized to: Grafana Cloud allows 10k active
metric series, 50 GB of logs and 50 GB of traces a month with 14 days'
retention, and 3 active users; PostHog 1M analytics events and 5,000
recordings a month. The OTel gateway drops every probe's span and keeps 25 %
of traces, services log at `info` and export metrics once a minute, and the
storefront and back office send page views only, with no autocapture and no
recording ([`infra/cluster/README.md`](../infra/cluster/README.md) has the
series arithmetic).

### The rehearsal on minikube

```sh
pnpm run dev-ports:free                 # the host fleet and the cluster rehearsal share one node
pnpm run infra:up -- --target lab
pnpm run infra:down -- --target lab
```

The same sequence on the lab's minikube, in its own `r10c` namespace: the lab's
Postgres, Mongo and Mailpit stand in for Cloud SQL, Atlas and the mail provider
(under their own database names and users), images are built into minikube's
Docker, the certificate is self-signed, and telemetry goes to the lab's own
Grafana. It writes into the lab's Mongo, so follow it with
`pnpm run back-office:dev:reset`. ⚠️ **Stage the demo on one fleet or the
other, never on both without a reset between.** The rehearsal's SQL stores are
its own databases (`workflow_rehearsal`, …) but its Mongo is the lab's, so a
`demo:stage` on the cluster after one on the host fleet finds no flow
registered under each moment's key, starts a new one, and writes a second
order beside the first; a step keyed on the first order then answers `422
idempotencyKeyReused` (measured 2026-12-08). A fleet that owns both its stores,
as the host fleet and the cloud's do, stages idempotently: on a fresh lab the
first stage took 12 minutes and the second, at once, 3 seconds, both 15/15. Until its down, no local fleet starts: the
ladder refuses one on stores the cluster fleet is writing, and a reset scales
that fleet to zero first (#790). A down whose census cannot read the stores (a
reset since its up wiped the users it reads as) still stops the fleet, and
drops the count rather than report the reset as a loss. Its secrets are in `infra/.overlay/lab/`,
gitignored. Not rehearsed, because the lab has neither: Cloud SQL's TLS and
Atlas's SRV connection.

⚠️ **To start the rehearsal over, also delete its disks inside minikube.**
`kubectl delete namespace r10c` and the `retained` PVs leave minikube's
hostpath directories (`minikube ssh -- sudo rm -rf /tmp/hostpath-provisioner/r10c`).
A fresh namespace then gets a new broker Secret, but the broker reopens its
old data directory and its old default user, and every service fails to
start with AMQP `invalid credentials` (measured 2026-11-25).

## Adding a project

Prefer the Nx generators, then mirror the workspace conventions (`@r10c/source`
exports, `tsconfig.lib.json`, add to root `tsconfig.json` references) — and **tag
the project** in its `package.json` `nx.tags` (see [Module boundaries](#module-boundaries)):

```sh
pnpm nx g @nx/next:app <name>-app
pnpm nx g @nx/react:lib <name>
```

The generators scaffold a **bundler** config (`vite.config.ts`, or
`rollup.config.cjs` on older ones). Delete it and wire the library the way
[How a library is built](#how-a-library-is-built) prescribes — that is not a
preference, it is what keeps `dist` collision-free.

Adding a **domain** = next port index → `300N`/`310N`, plus a seed row in
`apps/config-service/src/db.ts`. See [Adding an entity across the layers](#adding-an-entity-across-the-layers).

### How a library is built

**Every** library under `packages/` compiles per-file with `@nx/js:swc` — React
libraries included. There is no `rollup.config.*` or `vite.config.ts` left under
`packages/`, and that is the invariant to preserve:

```sh
# must print nothing
find packages -name 'rollup.config.*' -o -name 'vite.config.ts' | grep -v node_modules
```

(`vitest.config.mts` is unrelated — Vitest and Storybook still use vite. Only the
**build** is bundler-free.)

#### Recipe for a new library

1. Delete the generated bundler config.
2. Add the `build` target to `package.json` under `nx.targets` (paths are
   workspace-relative — copy from `packages/utils/ts/array/package.json`):

   ```json
   {
     "nx": {
       "tags": ["layer:…", "scope:…"],
       "sourceRoot": "packages/<path>/src",
       "targets": {
         "build": {
           "executor": "@nx/js:swc",
           "outputs": ["{options.outputPath}"],
           "options": {
             "outputPath": "packages/<path>/dist",
             "main": "packages/<path>/src/index.ts",
             "tsConfig": "packages/<path>/tsconfig.lib.json",
             "stripLeadingPaths": true
           }
         }
       }
     }
   }
   ```

3. Point the entry points at the **per-file** output — `./dist/index.js` and
   `./dist/index.d.ts` (`main`, `module`, `types`, and every `exports` condition).
   There is no `index.esm.js`; that name only ever came from rollup.
4. Add a `.swcrc`. Copy a sibling's; a library containing `.tsx` needs
   `jsc.parser.tsx: true` and `jsc.transform.react.runtime: "automatic"`.
   Keep the `exclude` list covering `.spec`/`.test`/`.stories` — swc compiles
   **everything** under `src`, so anything not excluded ships in `dist`.
5. In `tsconfig.lib.json`, exclude the same non-shipping files and **extend** the
   base `lib` rather than replacing it (see the trap below).

Verify with `pnpm nx build <lib> && pnpm nx typecheck <lib>` — `dist` must end up
with a matching count of `.js` and `.d.ts`.

#### Why no bundler

Bundling breaks three things at once:

| bundling does                                   | consequence                                                                                                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| merges modules into one file                    | each file's `"use client"` is **dropped**; only a bundle-wide `output.banner` survives, and it cannot describe a mixed client/server surface                                 |
| absorbs CommonJS dependencies                   | rollup emits an interop helper reading `typeof require`; against a Next server runtime that throws `dynamic usage of require is not supported`, killing any static prerender |
| writes the same `dist/` that `tsc --build` owns | the output collision behind [#27](https://github.com/r10c-technologies/r10c/issues/27) — a `TS6305` cascade of fake type errors                                              |

Per-file swc has none of these. `dist` ends up with exactly **two writers and
disjoint file sets**: swc emits `.js`/`.js.map`, `tsc --build` (the `typecheck`
target) emits `.d.ts`/`.d.ts.map`/`.tsbuildinfo`. Keep it that way — a build tool
that clears `dist` or emits its own `.d.ts` there reopens the collision. This is
also why `package.json` points at `./dist/index.js` and `./dist/index.d.ts`.

⚠️ **An app reopens it, which is why `typecheck` depends on `build`.** The rule
above holds for libraries because swc adds files; a webpack app sets
`output.clean`, so its `build` **empties** the very `dist/` the `typecheck`
target is emitting declarations into. The two targets are independent, so Nx is
free to run them at once for one project — and when it does, the bundle's clean
races the declaration emit and every spec that imports its own source reports
`TS6305`, then a cascade of fake `unknown` types on top.

It is scheduling-dependent, so it hides: the same commit passes locally, passes
on one CI shard, and fails on another simply because the task list is a
different length. `nx.json` therefore declares `targetDefaults.typecheck` as
`dependsOn: ["build"]`, which costs nothing — the two already run together in
every command that names both — and makes the ordering a fact rather than a
coincidence.

#### The declaration pass reports its errors

`@nx/js:swc` guards its `tsc` run with `skipTypeCheck && !isTsSolutionSetup`. This
repo **is** a TS solution setup, so the declaration pass — the one that writes the
`.d.ts` — always runs; `skipTypeCheck: true` only set `ignoreDiagnostics`. With
`noEmitOnError` (from `tsconfig.base.json`) still blocking the emit, a library
used to build "successfully" having written **zero `.d.ts`**, cache that success,
and leave a `.tsbuildinfo` that made the next `tsc --build` no-op. Every consumer
then reported `TS6305` against an import that was fine, naming none of the cause
(#276).

So no library sets the flag, and the executor's default prints the errors and
fails the build. **Do not add it back** — copying a sibling's target or a generator's
output is how it would return, which is why `@r10c/conventions` asserts that no
`@nx/js:swc` target carries `skipTypeCheck: true`. Turning the diagnostics on cost nothing measurable
(1.4–1.8s per library either way): the pass was already running.

⚠️ **Not as a CI flag.** `pnpm nx run-many -t build --skipTypeCheck=false` fails
every app, because Nx forwards the unknown option to `next build` and
`webpack-cli`, which reject it. The setting belongs on the library targets.

---

## Golden rules

1. **Dependencies point downward only.** `apps → shells → implementation → business → entifix → utils`.
   Never import upward (e.g. an `entifix` package importing from `business` or
   `shells`). The lint rule fails the build; if you feel the need to break it,
   the design is wrong — pass the dependency in as an argument or a `Context.Service`.
2. **Use-cases stay framework-free.** Anything in `business/ts/*` must import only
   contracts (`@entifix/business`) and Effect — never a transport, a React hook,
   or `effect/http`. If a use-case needs something, it _yields a `Context.Service`_;
   the composition root provides it.
3. **Inject with Effect, don't pass instances.** Wire new dependencies as
   `Context.Service` subclasses and provide them via `Layer` / `Effect.provideService`.
   A missing dependency should be a compile error, not a runtime one.
4. **Adapters are generic.** An adapter derives everything from entity metadata
   (`extractMetaEntity(Ctor).key`, `extractMetaAccessors(Ctor)`) and the shared
   (de)serializer. Don't hand-write per-entity mapping; if metadata can't express
   something, extend the decorators, not the adapter.
5. **Libraries compile per-file, never bundle.** Every `packages/*` library builds
   with `@nx/js:swc`; a `rollup.config.*`/`vite.config.ts` under `packages/` is a
   regression. Bundling drops `"use client"`, inlines CommonJS, and collides with
   the `.d.ts` that `tsc --build` writes to the same `dist`. See
   [How a library is built](#how-a-library-is-built).
6. **Only the slice shell logs, retries or answers a failure.** A use case or
   a cell returns an outcome — a report, a typed failure with a permanent
   `code` — and the slice's `@r10c/shells-effect-<slice>` logs it with that code,
   its category and the trace id, never `String(error)`
   ([ADR 0064](adr/0064-failures-reach-the-slice-shell.md)). Each part is a lint
   rule with a planted violation in `@r10c/conventions`:
   - `Effect.log*`, `Effect.annotateLogs`, `Effect.withLogSpan` and `console.*`
     fail lint anywhere under `packages/business` or `packages/implementation`
     (specs and stories excepted). Every one of those projects spreads
     `silentLayerConfig` from the root `eslint.config.mjs`, because a flat-config
     glob resolves against the config that declares it and `nx lint` loads the
     project's own.
   - An app under `apps/*-service/src` only mounts its shell:
     `HttpRouter`, `effect/http-api` and `@entifix/*/engine` fail lint there
     (`serviceAppConfig`), and `@r10c/docs-check` asserts each deployment imports
     exactly its own slice's shell.
   - A bus consumer never retries in process — redelivery is its retry — so an
     `Effect.retry` or `On(…).retry` inside a `subscribe(…)` handler fails lint
     in any Effect shell (`sliceShellConfig`), and the slices register holds
     every subscription's `maxAttempts` to the fleet delivery budget of 5.
     In-process retries are sized by each service's config-service `retry` rows.
   - A failure has one shape and is told apart by its tag, everywhere under
     `packages/**` and `apps/**`, specs included: a `HttpServerResponse.json` or
     `NextResponse.json` whose body carries an `error` or `message` key fails
     lint (answer `application/problem+json` through `respond` or `problemOf`),
     and so does `instanceof` against anything named `…Error`, `…Refused` or
     `…Failure` (match with `catchTag` or `Predicate.isTagged`; a browser decodes
     a body back into its failure with `decodeProblem` and renders it with
     `useErrorMessage`). `no-restricted-syntax` does not merge across config
     objects, so the two narrower lists above spread the same selectors, and a
     project whose config adds a preset after the base — `flat/react`,
     `flat/react-typescript` — spreads `failureShapeConfig` after it.
     `@r10c/conventions` reads every project's resolved config and fails one
     that lost them.
   - A business package never answers HTTP: `effect/http` and `effect/http-api`
     fail the boundary rule under `layer:business`, as they do in an `http` cell.

## Module boundaries

The golden rule above is **enforced**, not just reviewed. Every project declares
`nx.tags` in its `package.json`, and `eslint.config.mjs` turns those tags into
`@nx/enforce-module-boundaries` constraints across these dimensions:

| Dimension    | Tags                                                                        | Rule                                                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **layer**    | `layer:app` › `shell` › `implementation` › `business` › `utils`             | depend only on layers **below** (`shell`/`business` also allow ordered same-layer)                                                                                   |
| **scope**    | `scope:{marketplace, marketplace-admin, auth, transaction, config, shared}` | a domain may depend only on itself or `scope:shared` (the reusable core)                                                                                             |
| **business** | `business:vocabulary` ‹ `business:policy` ‹ `business:domain`               | a contract may use the vocabulary, a domain both, never another domain                                                                                               |
| **shell**    | `shell:base` ‹ `shell:{domain, platform}`                                   | a slice's shell mounts onto the base, never onto another slice's shell                                                                                               |
| **host**     | `host:next`, `host:effect`                                                  | a `host:next` app may **not** import `@entifix/{mongo,sql,redis,amqp,workflow}` or a subpath                                                                         |
| **tech**     | `tech:{react, next, http, mongo, redis, sql}`                               | a cell may not import what it would talk through — adapters, drivers, state libraries; an `http` cell nothing that serves (`effect/http*`, `@entifix/service-shell`) |
| **type**     | `type:testing`, `type:e2e`, `type:storybook`                                | spec files may import `type:testing` libs; source files may not                                                                                                      |

`@entifix/*` is not in the table because it is not a project: it is installed
from the registry, carries no tags, and any layer may import it. Its own
ordering is entifix's `tier:*` contract, checked in the entifix repository.

The rule ANDs every constraint a project's tags match, so the dimensions compose.
Consequence: **to make an edge legal, retag the project — never relax the rule.**
Adding a new project without tags leaves it on the permissive `*` catch-all; give
it the right `layer:`/`scope:` (plus `business:` under `packages/business`, and
exactly one `tech:` under `packages/implementation`, which `@r10c/docs-check`
asserts).
Verify with `pnpm nx run-many -t lint`.

**Why `business:*` exists.** `@entifix/authz` holds the authorization
vocabulary (`Permission`, `Role`, `can`) that `business-ts-authn` needs in order
to give `UserIdentity` a role. That is a same-layer edge, which the `layer:*`
dimension alone would either forbid outright or open up completely — so the
business layer got one ordered dimension, `policy` ‹ `domain`. A domain package reaches down
to policy; it still cannot import a sibling domain. `vocabulary` sits below
both since ADR 0082: a sale unit, its scale and `lineTotal` are values a
publication, an order line and a stock movement must all name, and a
contract may not import another policy package — so the values no contract
could otherwise reach moved one rung down, rather than every contract carrying
its unit as an unchecked string.

**Why `shell:*` exists.** Same story one layer up. `layer:shell` allows
same-layer edges, and `shell:*` orders them. `shell:base` is
`@r10c/shells-effect-service`, the fleet composition every Effect service shares;
`shell:domain` is one slice that owns a domain (a Next shell, or a slice's
Effect shell) and `shell:platform` one that declares none (`transaction`). A
domain or platform shell may import the base and never another shell; the base
imports neither, so it cannot come to depend on what is composed onto it
([ADR 0064](adr/0064-failures-reach-the-slice-shell.md)). `@r10c/docs-check`
asserts every Effect shell is the base or scoped to exactly one declared slice.

**Why `host:*` exists.** Apps sit at the top layer, so nothing stopped a Next app
from importing `makeMongoRepository` and writing a database directly — the one
hole in "one writer per database"
([ADR 0008](adr/0008-domain-modules-and-service-topology.md)). Next apps carry
`host:next`, and a `bannedExternalImports` constraint makes importing
`@entifix/mongo`, `@entifix/sql`, `@entifix/redis` or `@entifix/amqp` — or any
subpath of them — a build failure. ⚠️ It used to be a tag rule
(`runtime:datastore` on the in-tree clients); an installed package carries no
tags, so that form would have kept passing while matching nothing. A Next
backend is composition — cookies, proxying, RSC aggregation — never data access.

**Why `tech:*` exists.** An implementation cell depends on entities, use cases
and ports, and the mechanism behind a port is chosen at composition
([ADR 0060](adr/0060-the-implementation-layer-cells.md)). What the cell is
_written in_ decides what it may not _talk through_: a `react`, `next` or `http`
cell is banned from every adapter and driver, a persistence cell from UI, HTTP
and every engine but its own. The rule is a list of specifiers, and a list fails
silently, so `@r10c/conventions` lints a planted `@entifix/rest` import at a path
inside a real cell and fails if the build would let it through. A new cell is
`packages/implementation/<key>/<tech>`, named
`@r10c/implementation-<key>-<tech>`, tagged `layer:implementation`, its `tech:`
and the scope of the slice that owns its domain.

## Entities

- Private fields use `#name`; expose them through `@accessor()`-decorated
  getters/setters so `MetaEntity` introspection works. A field without an
  `@accessor()` getter is invisible to adapters.
- Give every entity a kebab-case `key` (`@entity({ key: 'product-brand' })`). The
  key is the REST route **and** the Mongo collection name — keep them aligned.
- Model relations with `EntityLink` / `EntityCollectionLink`, initialized in the
  constructor, exposed via a read-only `@accessor()` getter (no setter). The
  deserializer populates them in place.
- Entity packages must ship a **stage-3 `.swcrc`** (`decoratorVersion: "2022-03"`,
  no `legacyDecorator`). The same applies to `.spec.swcrc` if the package has
  tests that construct entities — a legacy-decorator spec miscompiles `@entity`
  and throws at runtime.

## Adding an entity across the layers

1. **Define** it in `business/ts/<domain>` — `@entity`/`@accessor`, links as
   `EntityLink`. Reuse an existing use-case factory (`loadUCFactory`, `getUC`, …)
   unless the flow is genuinely new. Give `@entity` a `labelKey`/`pluralKey` and
   every `@accessor` a `labelKey` (plus `enumLabelKey` when it is an enum), then
   add the matching subtree to the `entity` namespace in
   `packages/business/ts/i18n/src/{es,en}/entity.ts`. Keys mirror the
   entity's own `key`, so they are derivable: `entity:product.fields.code`. See
   [I18N.md](I18N.md).
2. **CRUD surfaces** — one `makeEntityCrud(Ctor, { … })` call in the domain
   shell's `catalog-crud.tsx`, naming the route, the catalog key, which adapter
   answers for the record, what the form hides, and where any picker looks. It
   returns the list page and the single-record page; both hosts (route and
   workspace tab) mount the same pair. There is **no organism to write** — the
   table and form build themselves from the entity's accessor metadata.
   A screen the factory cannot express is still a hand-written component in
   `shells/next/<shell>`; that is the exception, not the starting point.
3. **Routes** — a `page.tsx` and a `[slug]/page.tsx` in the app, each a
   nine-line re-export. Next needs a module per path, so these stay.
4. **Backend endpoints** — one `defineEntityApi(Ctor, key, { verbs, guard })`
   declaration in the domain's `packages/implementation/<domain>/http` cell,
   served by the slice shell with `entityApi(declaration)` and listed in the
   slice's `exposedAPIs`, which `@r10c/slices` checks against what the shell
   serves ([ADR 0071](adr/0071-http-cells-hold-descriptors-and-the-slice-shell-builds-the-api.md)).
   Storage comes from the `EntityRepositoryFactoryTag` the host's
   `fleet*MongoLayer` provides, so the declaration names no database.
5. **Config** — if it introduces a new service/URL, add a seed row in
   `apps/config-service/src/db.ts`; never hardcode a URL or connection string.
6. **Check the catalogs** — `node tools/check-i18n.mjs`. A key present in `es`
   and missing in `en` will already have failed the build, but this also catches
   empty values and placeholder drift.

## Adding a use case, step by step, and what each step cost

The worked example is #641 (plan 1.17): the operator authors the phone models a
product can fit, a vendor's specification names the ones it fits, the
publication carries them, and the storefront filters by the buyer's phone. It
touches every layer and both apps, and it was measured as it was built. Use it as
the checklist for a change of the same shape. The cost of each step is the count
of files it forced and which gate caught what was missed.

The totals were **88 files** (19 new, 69 changed, about 2,000 lines, half of it specs)
against a prediction of 52. The work was eleven commits and **no new store,
slice, route permission or flow**. The prediction missed three costs: the specs
that pin full lists by hand, adapter test doubles that must grow with every
adapter, and a control entifix does not have yet.

### The steps, one per file touched

**1. The entity and its verbs**, in the owning domain
(`packages/business/ts/catalog-reference`):

- `entities/device-model/{device-model.entity.ts,index.ts}` + spec: `@entity`
  with `labelKey`/`pluralKey`, every `@accessor` typed and labelled, `filterable`
  on what a picker searches, `type: 'revision'` because the record is authored.
- `use-cases/{retire,restore}-device-model/` + the two verb spec tables: one
  `@useCase` each, the shared `retireReferences` run.
- `src/index.ts`, `use-cases/index.ts`: exports.
- A rule two domains share goes in a `business:policy` package, here
  `catalog-contracts/src/values/device-model-fit.ts` + spec. The vendor's domain
  may not import `catalog-reference`, so `universal` and its typed failure live
  where both can reach them, the way `mediaRefusal` does.
- `tools/capabilities/.../catalog-reference.capabilities.ts`: one entry per
  `@useCase` ([ADR 0080](adr/0080-a-capability-register-holds-one-thin-entry-per-use-case.md)).
- `tools/slices/src/revision.spec.ts`: the entity is declared authored or
  excluded.

**2. Serving and seeding it**, in its slice:

- `packages/implementation/<domain>/http/src/<domain>-api.ts`:
  `defineEntityApi` and the two `verbEndpoint`s.
- `packages/shells/effect/<slice>/src/endpoints.ts`: `entityApi(...)`.
- `tools/slices/src/slices/<slice>.slice.ts`: five `exposedAPIs` lines.
- `apps/<service>/src/<entity>-temp-data.ts` + `seed.ts`. The seed writes only
  into an empty collection, so a machine that already has data needs a
  `dev:reset`.

**3. The back-office screen:**

- `client/client-types.ts`, `client/adapters/create-client-adapters.ts`: a REST
  context, a writer and a use-case runner.
- `client/catalog-crud.tsx`: one `makeEntityCrud`.
- `catalog-surfaces.ts`: one `catalogSurface`. The nav entry, the palette's
  create command and the record search source are derived from it, at no
  further cost.
- `client/reference-labels.ts`: so an id renders as a name (entifix 0030).
- `apps/back-office-app/.../catalog/<key>/{page.tsx,[slug]/page.tsx}`.
- `i18n/src/{es,en}/entity.ts` and `{es,en}/r10c.ts` (nav label).
- **Specs that pin a full list:** `catalog-surfaces`, `nav`, `commands`,
  `reference-labels` and `search-sources` specs, plus every spec that builds
  the adapter set by hand (`client-pages`, `product-setup-wizard`,
  `marketplace-admin-context`, `offering-regions`).

**4. The member on the record that uses it:**

- `product-specification.entity.ts`: the new member.
- `values/specification-media.ts` + spec: the save rule, run on both write
  paths.
- The domain's http cell + spec: the rule's failure in `errors` and in
  `prepare`/the create.
- `i18n/{es,en}/errors.ts`: the failure's code.
- The editing control, here a wizard step's `<EntityField render>`, since
  entifix has no editor for a list of ids
  ([entifix #296](https://github.com/r10c-technologies/entifix/issues/296)).
  A new cross-package import also needs `pnpm nx sync`, a `package.json`
  dependency and a lockfile change.

**5. The publication snapshot**
([ADR 0049](adr/0049-the-publication-snapshot-carries-what-the-storefront-renders.md)):

- `catalog-contracts/.../catalog-publication.ts` + spec: an optional member,
  read so that it never rejects.
- `transition-offering.ts` + spec: copied, absent rather than `[]`.
- `published-offering.entity.ts` + spec: the projected member.
- `published-catalog/mongo/src/published-catalog.ts` + spec. The spec's
  exhaustive `Record<keyof CatalogPublication, true>` fails typecheck until the
  projector copies the new member.

**6. The storefront:**

- `catalog-reference/next/src/vocabulary.ts` + spec: one loader.
- `marketplace-catalog/next/src/search-query.ts` + spec: one URL param and its
  condition, checked against the allowlist at module load.
- `shells/next/marketplace/src/lib/catalog/*` + specs: the control, and
  `offering-listing.tsx` to mount it.

**7. e2e (mock):** the back-office and storefront mock servers learn the new
collection, then one journey per surface, plus a screen in `a11y.mock.spec.ts`.
Tag existing journey data instead of adding rows, because several journeys
pin a result count. Mount a listing control inside the filter panel (its
`children` slot) so it folds away at 320px.

**8. Docs:** a row in BUSINESS-ARCHITECTURE's glossary, and a `Revised:` line on
each ADR the change makes stale (0022, 0034, 0049).

**9. The live pass:** `dev:reset`, since the seed only fills an empty
collection. Then hand-publish an event through the RabbitMQ management API, as
[The live pass](#the-live-pass) describes, and query the read model with
`rsql=`. An unknown parameter such as `filter=` is ignored silently and returns
the unfiltered page, so check that one filter returns fewer rows than another.

### The toll, by concern

| Concern                          | Files it forced | Did a gate catch a miss?                                                                     | Could a generator have removed it?                         |
| -------------------------------- | --------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Entity + verbs                   | 9               | spec tables, 100% coverage                                                                   | Partly: the verb pair is copied from brand nearly verbatim |
| i18n (two locales)               | 6               | catalog parity, `i18n-check`                                                                 | No: the copy is the work                                   |
| Capability register              | 1               | yes: an unknown screen, and a CRUD entry whose permission only `*:*:*` grants                | No                                                         |
| Slices (`exposedAPIs`, revision) | 2               | yes: the revision gate named the undecided entity                                            | Yes: `exposedAPIs` lines are derivable from the descriptor |
| Permissions (`ROLE_PERMISSIONS`) | **0**           | `*:retire`/`*:restore` already wildcard the entity key                                       | —                                                          |
| Flows                            | **0**           | —                                                                                            | —                                                          |
| Seed and reset                   | 2               | none (a stale lab shows nothing)                                                             | —                                                          |
| Snapshot widening                | 8               | yes: the projector's exhaustive record                                                       | No: each copy is a decision                                |
| Back-office screen and nav       | 9               | yes: 15 failures in 7 pinned-list specs across two projects; `TS2739` in 4 adapter doubles   | **Yes**: pinned lists and hand-built adapter doubles       |
| Missing framework control        | 3               | none: the generic form would have shipped raw ids                                            | Yes, in entifix (#296)                                     |
| Storefront filter                | 8               | allowlist assertion at module load                                                           | —                                                          |
| e2e + a11y                       | 8               | yes: the 320px reflow journey caught the phone control pushing the first card below the fold | No: a real layout regression                               |
| Docs and ADR bookkeeping         | 4               | `sync-docs --check`, `docs-check`                                                            | —                                                          |

### Verdict on "safe but not cheap"

**Safe: confirmed.** Every omission that would have reached a user was caught
by a gate before the commit:

- an undecided revision;
- a screen the capability register could not find;
- a projector that dropped the member;
- a key missing from one locale;
- an adapter double missing a field;
- a control that broke the 320px reflow.

The one hole is a framework gap, not a missing check. The generic form would
have rendered raw ids, and nothing fails on that.

**Not cheap, but the cost sits in tests, not code.** About half the touched
files are specs, and a fifth of those only restate a list the code already
derives. Two reductions would remove most of that toll. They are proposed as
Discussions, not done here:

- assert pinned lists against the surface table rather than literals
  ([#721](https://github.com/r10c-technologies/r10c/discussions/721));
- build adapter doubles from `createClientAdapters()` with overrides
  ([#722](https://github.com/r10c-technologies/r10c/discussions/722)).

The time recorded for the run measures agent wall-clock, not a person's day,
so compare the file counts, not the minutes.

## Adding a sheet import

Three imports load rows from a spreadsheet — the catalog (ADR 0084), a
vendor's customers (ADR 0088 §8) and their prices (ADR 0088 §10) — and all
three run on entifix's sheet import (entifix ADR 0037). A fourth writes the
parts that are its own and nothing else:

| Part                        | Where                    | Yours to write                                                                                   |
| --------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------ |
| `SheetLayout` + row reading | business, `values/`      | the columns, their headers in `es` and `en`, the required ones, and what a row's cells mean      |
| the use case                | business, `use-cases/`   | `importRow(row, rowKey)`: write the row or answer `refuseRow(code, column)`; then the record     |
| `claimed` / the row's write | the store's `mongo` cell | one unit claimed by `rowKey`, conditional on what the row read; the record via `writeRecordOnce` |
| the wizard                  | the domain's Next shell  | a thin `SheetImportWizard`: copy keys, `interpret`, `payloadOf`, `submit`, an optional summary   |

What you do **not** write, because `runSheetImport` and the wizard already
do: the cap (a sheet past it is refused whole, before any row), counting the
rows the browser could not read, reading a row's claim again after a refusal
(so a row another attempt at the same sheet wrote is answered as written),
the header matching, the template download, the review table and the draft.
A copy of any of those in an importer is the debt this section exists to
stop; `@entifix/business`'s `SheetImportStatuses` and `SheetImportRejection`
are the record's status and rejection shapes, so an importer declares no
status enum of its own.

Each row's codes are `errors` catalog keys, so `@r10c/i18n-check` covers
them, and the live pass for an import fires a burst over one key and over one
record and asserts the invariant, not just the happy path (see
`apps/fleet-e2e/src/commerce/customer-price-import.live.spec.ts`).

## Backends

- Compose `@entifix/service-shell` through `@r10c/shells-effect-service`
  (`makeFleetServiceLayer`, the `fleet*Layer` helpers, `serviceBaseRoutes`); keep
  the service to composition — routes and persistence are cells, rules are use
  cases (ARCHITECTURE → [Where a service's code lives](ARCHITECTURE.md#where-a-services-code-lives)).
  Health and shutdown come from the base.
- A write that emits an event, a fold that must run once, and a flow step that
  may be redelivered all run on the **unit of work** (entifix 0009) — never on a
  driver session opened by hand.
- A route set whose handlers need the host's services names them with
  `makeEntityRoutes.for<R>()(Entity, options)`, which keeps the entity and the
  guard inferred. A single call with explicit `<T, R>` is refused at its
  `guard` since entifix 0.8.0, rather than widening it to every kind.
- A server-side read narrowed to an embedded member names its path directly
  (`'lines.offeringId' satisfies EntityMemberPath<…>`), and a bulk selection is
  read with `repository.load(loadRequestFor(selection, page))`. Neither needs a
  cast.
- A cell's spec reaches 100% over driver fakes and contract suites
  ([ADR 0063](adr/0063-a-cell-reaches-full-coverage-through-fakes-and-contract-suites.md)),
  never a real database; a race is proven against the live lab.
- **A new port ships its suite and its double.** Declare the port in its
  business package and add `describe<Port>Contract` plus an in-memory double
  under `src/testing/`, exported at the package's `./testing` subpath with
  `vitest` as an optional peer. The package's own spec runs the suite against
  the double; every implementation's spec runs it against itself. HTTP specs
  use the double rather than writing their own.
- The helpers cell specs share are `@r10c/testing-cells/mongo`:
  `mongoCellWorld` and `failNth`.
- ⚠️ A refusal is a registered failure, never a hand-written `{ error, code }`
  body: `@r10c/i18n-check` reads the codes from the failure registry, so a code
  that is not a failure's is one no gate can see.
- Resolve runtime config from config-service at boot (`loadRemoteConfiguration`),
  never from ad-hoc `process.env` beyond a single bootstrap value (e.g.
  `CONFIG_API_URL`, `CONFIG_PG_URL`).
- Any secret in a diagnostic response must be run through `redactConfiguration` /
  `redactValue`.
- Add native drivers (`mongodb`, `@effect/sql-pg`) to the service's
  `webpack.config.js` `externalDependencies`, and externalize `tslib`.
- Keep a DB driver (`@effect/sql-pg`) on the same Effect release as `effect`
  itself — every `@effect/*` package peers on the matching `effect`, and a
  mismatch breaks `pnpm install` (see [[backend-db-connectivity]]).

## Testing

One runner: **Vitest**, configured once in `vitest.shared.mts`. Every project's
`vitest.config.mts` is a few lines calling `defineEntifixTest`. Decorators are
compiled by `unplugin-swc` because Vite's oxc backend does not implement
stage-3 decorators, and entity metadata depends on them.

Every `packages/*` project is gated at **100%** statements, branches, functions
and lines. Apps are excluded — their `*-e2e` projects cover them. The shared
exclusion list lives in `vitest.shared.mts`; adding to it needs a stated
reason, otherwise the gate erodes. A genuinely unreachable defensive branch
gets `/* v8 ignore next */` plus a comment saying why, not a contorted test.

```sh
pnpm nx test <project> --coverage
pnpm nx run-many -t test --coverage
```

### Which double to reach for

The kind of double is decided by where it lives, in
`@entifix/testing-unit`:

| Kind               | What it is                                                 | Where                  |
| ------------------ | ---------------------------------------------------------- | ---------------------- |
| **Stub**           | Canned answers, nothing asserted on it                     | inline, or `makeStub*` |
| **Fake**           | Working in-memory implementation of a driven port          | `.` (`makeInMemory*`)  |
| **Driver fake**    | Fake of a _third-party client_, one level below an adapter | `./drivers`            |
| **Recording fake** | A fake that records what happened, asserted as state       | `.` (`makeRecording*`) |
| **MSW**            | The boundary for everything HTTP                           | `./http`               |

Prefer a recording fake over a mock with call assertions: `expect(bus.published)`
reads as state, a spy protocol does not. Mocks are for the cases where the
behaviour _is_ the interaction — event publication, lock ordering, rollback.

**Driver fakes, not port fakes, for adapters.** A fake at the port level
replaces the adapter, so the filter translation, the `SET NX PX`, the envelope
framing and the error mapping all go unmeasured while coverage still reports
the port as exercised. The driver fakes sit one level lower so the real adapter
runs against them.

**No HTTP without MSW.** `setupEntifixServer` sets `onUnhandledRequest: 'error'`
— a request nobody stubbed fails the test instead of escaping to the network.
No spec assigns `global.fetch`.

**Contract suites.** Each driven port has one suite in `./contracts`, run
against _every_ implementation: the in-memory fake and the real adapter over
its driver fake. That is what stops a fake from quietly becoming a more
forgiving version of the thing it stands in for.

Two packages cannot use the test library: `@entifix/business` and
`@entifix/transactions` define the interfaces it is built on, so depending on it
from them is a cycle. They keep local doubles.

Elsewhere, add it as a `devDependency`, then `pnpm install` and `pnpm nx sync`.

### One catalog for every storefront fixture

`@r10c/testing-catalog-fixtures` (`packages/testing/catalog-fixtures`) is the
storefront's test catalog: published offerings, brands, categories and vendors
as JSON in the entity wire shape, sized for paging and facets. The storefront's
`mock` e2e backend serves those files, and Storybook reads them through
`catalogFixtures()`, which builds `@entifix/static` repositories. So both see
one catalog. Its own spec validates every row against the entity metadata and
the cross-references between sets, and it pins what the set is for: at least
30 offerings, three vendors, two currencies, a three-level tree, and retired
reference rows. A fixture edit that breaks any of those fails the build.

It is `type:testing` and carries no `layer:` tag, which puts it under the
catch-all and lets it import business entities. Only specs, e2e and Storybook
may import it.

⚠️ `like` does not fold accents, so `?q=jarron` misses "Marea Jarrón". The
fixture keeps that row on purpose. A journey that searches must type the accent,
and one that needs folding is asking for a feature the query protocol lacks.

### E2E and `E2E_PROFILE`

E2E suites run in one of two profiles, selected by `E2E_PROFILE` and provided by
`@entifix/testing-e2e`:

| Profile          | What is real                           | Infra | Where              |
| ---------------- | -------------------------------------- | ----- | ------------------ |
| `mock` (default) | the app / service under test           | none  | every pull request |
| `live`           | everything, down to Mongo and RabbitMQ | yes   | locally, on demand |

```sh
pnpm nx e2e back-office-app-e2e                       # mock
pnpm nx e2e marketplace-admin-service-e2e                   # mock
pnpm nx e2e stock-service-e2e                               # mock
pnpm nx e2e sales-service-e2e                               # mock
pnpm nx e2e settlement-service-e2e                          # mock
pnpm nx e2e order-service-e2e                               # mock
pnpm nx e2e payment-service-e2e                             # mock
pnpm nx e2e fulfilment-service-e2e                          # mock
pnpm nx e2e transaction-service-e2e                         # mock
pnpm nx e2e auth-service-e2e                                # mock
pnpm nx e2e marketplace-app-e2e                             # mock
pnpm nx e2e realtime-service-e2e                            # mock

pnpm run back-office:dev                                    # then, in another shell:
E2E_PROFILE=live \
  MARKETPLACE_ADMIN_SERVICE_URL=http://localhost:3101 \
  MARKETPLACE_SERVICE_URL=http://localhost:3100 \
  pnpm nx e2e back-office-app-e2e

pnpm run mp:dev:reset                                       # then, in another shell:
E2E_PROFILE=live MARKETPLACE_SERVICE_URL=http://localhost:3100 \
  pnpm nx e2e marketplace-app-e2e

# A live service run signs its own tokens, so it needs the deployment's key
# pair — there is deliberately no fallback to the fixture key, which would fail
# as "unauthorized" rather than "you did not configure this".
E2E_PROFILE=live STOCK_SERVICE_URL=http://localhost:3108 \
  JWT_PRIVATE_KEY="$(…)" JWT_PUBLIC_KEY="$(…)" \
  pnpm nx e2e stock-service-e2e

E2E_PROFILE=live SALES_SERVICE_URL=http://localhost:3109 \
  JWT_PRIVATE_KEY="$(…)" JWT_PUBLIC_KEY="$(…)" \
  pnpm nx e2e sales-service-e2e
```

The order, payment, settlement, fulfilment, transaction and realtime services have
`mock` specs only; their live coverage is `fleet-e2e`
([The live pass](#the-live-pass)), which runs the whole fleet together.

`mock` is the default because the default has to run anywhere. `live` never
falls back: a missing target URL **throws**, because a suite that skips itself
reports green for a run that tested nothing.

⚠️ **A `mock` run can be blind to the whole question a suite exists to answer.**
The storefront reads in server components, so its `mock` profile fakes
marketplace-service _inside the Next process_ — which means an app reading no
backend at all would pass every mock spec. `storefront.live.spec.ts` is the half
that can tell, and it asks marketplace-service directly whether
`published-catalog` holds the seed's publications **before** it opens a page:
the storefront's read path never rejects, so an empty projection renders as a
finished, quiet catalog rather than as a failure. It also wants a lab that has
not drifted — `mp:dev:reset`, because a hand-published offering changes the
counts it asserts. See
[FRONTEND.md → Proving it](FRONTEND.md#proving-it-which-the-mock-profile-cannot).

**A `mock` run refuses a development server.** Playwright's
`reuseExistingServer` attaches to whatever already listens on the app's port, so
a suite started while `back-office:dev` is up tested a `next dev` bundle against
the _real_ fleet while reporting on a hermetic run — and could fail, or pass, for
reasons unrelated to the code. Reuse stays (turning it off costs a production
build every time); the assumption is checked instead. `assertExpectedServer` runs
as `globalSetup`, reads `mode` from `/api/health/live`, and fails the run before
the first spec. `ENTIFIX_E2E_ALLOW_DEV_SERVER=1` opts out. `live` is exempt: it
expects an already-running app and makes no hermeticity claim.

**Both profiles run chromium**, and `E2E_BROWSERS=all` adds firefox and webkit
(after `pnpm exec playwright install`). Interception is `page.route()`, which
behaves identically everywhere, so the other engines re-assert the same wire
traffic; and insisting on three engines only made a `live` run fail on a browser
nobody had installed. Cross-browser rendering is worth checking deliberately.

**`mock` is not a stub of the answers.** For an app suite the browser talks to
msw handlers (`@msw/playwright`, over `page.route()` — nothing is added to the
application bundle) backed by `makeEntityBackend`, which is assembled from the
production query pipeline: `parseLoadRequestParams` → `loadUCFactory` →
`makeMongoRepository` → the fake Mongo driver. For a service suite,
`serveTestService` boots the service's **real router** through the real
`makeServerLayer` on an ephemeral port, with only the connection Layers replaced
by driver fakes. Both profiles therefore agree on filtering, sorting, paging and
the `400` the metadata allowlist produces — which is what lets one spec suite
serve both.

**Spec layout.** Selection is by filename, enforced by the config presets
(`testIgnore` for Playwright, `exclude` for Vitest) — never by an in-spec
`test.skip`, so a run with the wrong environment fails loudly:

```
<journey>.spec.ts        profile-agnostic — runs in BOTH profiles
<journey>.mock.spec.ts   mock-only: wire assertions, injected failures
<journey>.live.spec.ts   live-only: real infra, seeded data
```

Put a journey in `*.spec.ts` unless it _cannot_ run in both.

⚠️ **A concurrency property is one of the things that cannot.** The `mock`
profile's Mongo is an in-memory object graph driven by one thread, so its
`withTransaction` is bookkeeping rather than isolation and every "race" resolves
in the order it was written. `stock-service-e2e/src/…/concurrency.live.spec.ts`
is live-only for that reason: it fires a parallel burst of reservations at one
unit of availability and asserts exactly one `201`, which is the whole of what
ADR 0010's conditional write claims. A green mock race would assert nothing and
read as coverage.

**Asserting emitted telemetry.** Because `serveTestService` runs the real
`AppLayer`, a service can merge an observability layer built with **in-memory
exporters** and assert on what it emitted. `@entifix/service-shell` exports
`makeInMemoryObservabilityLayer(serviceName)` (real logger replacement + OTel
tracer, in-memory sink + span exporter); the mock `mock-service.ts` merges it and
re-exports `capturedLogRecords`/`capturedSpans`, and `logging.mock.spec.ts`
asserts a request produces a structured record carrying its span's `trace_id`.
It is a `*.mock.spec.ts` because it reads an in-process sink; the same guarantee
against real infra is checked by hand (logs in Loki, the trace in Tempo).

**Signing a suite in.** Both Next apps are behind the auth proxy, so a spec
that navigates without a session gets a redirect instead of a page. Two things
follow, and a new gated e2e project needs both:

- **`seedSession(context, { roles })`** (`…/playwright`) puts a session on the
  browser context before the first navigation. In `mock` it fabricates the
  cookie — deliberately unsigned, since the only things exercised there are the
  proxy's presence check and the server-rendered nav filter, and the
  services are msw fixtures anyway. In `live` it performs a **real sign-in**
  through Zitadel's hosted v2 login, so the token is one auth-service minted and
  the downstream `requirePermission` checks are genuinely hit — which is why the
  fixture switches on v2's **routes** (`/loginname`, `/password`, `/mfa/set`,
  `/accounts`) rather than on `data-testid`s, v2 reusing those across screens.
  Wire it as an `auto` fixture
  (see `back-office-app-e2e/src/support/fixtures.ts`) so a new spec cannot
  forget it.
- **`readyPath`** on `defineEntifixE2eConfig`. Playwright polls a URL to decide
  the server is up, and that URL has to be outside the gate _and_ free of backend
  dependencies: probing `/` redirects to a sign-in that is not running, and
  probing `/api/config` 500s until config-service is. back-office-app
  exposes `/api/health` for exactly this and exempts it in the matcher.

A guarded **service** suite takes the same shape: `defineServiceE2e` accepts an
`authorization` hook so the journeys run as a principal instead of every spec
turning into an authentication test. The guard itself is asserted separately,
where omitting or corrupting the header is the point.

**Resolution.** Every `e2e` target gets `NODE_OPTIONS=--conditions=@r10c/source`
from `nx.json`. Vitest applies that condition itself, but Playwright resolves
specs with plain Node and would otherwise land on a package's `dist/` — which
works on a machine with a stale build and fails on a clean checkout.

### The live pass

A sequential live check proves nothing about a race, a killed process or a
stream under load — flows have shipped green with defects only a parallel burst
found. `@r10c/fleet-e2e` is the run that does, and it has **no mock half**: under
the default profile it collects nothing.

```sh
pnpm run back-office:dev:reset        # a fresh lab: the specs consume stock
# then, in another shell, once every port answers:
E2E_PROFILE=live pnpm nx e2e fleet-e2e
```

It needs the whole fleet `back-office:dev` starts — both flow runners
(`34103`, `35103`) included — and nothing else: every URL defaults to the lab's
canonical port, the signing key and the crossing tokens are read from
config-service where the fleet reads them, and the stores are read directly at
`mongodb://…:30017` for the invariants. Files run one at a time, because the
specs kill fleet processes: a process the pass killed is started again from its
build, detached and outside Nx, so **restart the fleet before working in it
again**.

| Spec                 | What it does                                                                                                             | The invariant                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel-vs-dispatch` | ten labelled COD orders, `cancel` and `dispatch` fired at each at once                                                   | exactly one wins per order, and the loser leaves nothing half-done                                                                                                                 |
| `delivery-tracking`  | a COD order dispatched with and without a guide, its receipt on the stream; then guide-vs-dispatch at six orders at once | refused `guideMissing` without a guide; the order carries the guide, the receipt hears it by its digest, the simulated courier delivers; each order ends with its shipment's guide |
| `refund-burst`       | twenty partial refunds at one paid order, each its own command                                                           | refunded ≤ captured, and the counter, the records and the answers agree                                                                                                            |
| `mixed-basket`       | one basket across both seeded vendors, card and COD, then delivery                                                       | one capture allocated to the card order; one sale line per vendor at its cut, `collectedBy` the vendor for COD                                                                     |
| `runner-kill`        | ten checkouts, runner 1 SIGKILLed with all ten in flight                                                                 | every flow completes once: one order, one allocation, the ledger down by ten, no hold left                                                                                         |
| `fanout`             | fifty streams through the edge — two vendors' members, ten capability holders — under a checkout burst on both vendors   | no frame outside its audience; every member hears its own burst, every holder its flow                                                                                             |
| `restart`            | realtime-service SIGTERMed under thirty streams, a checkout while it is down                                             | every stream drained with a `retry:` inside the dial and not all alike; every reconnect `200`; the missed flow caught up                                                           |
| `reauth`             | a stream on a 70 s token                                                                                                 | `event: reauth` inside the margin before `exp`, nothing after                                                                                                                      |
| `broker-outage`      | the broker stopped for 100 s (past the old five-sweep window), a publication written meanwhile, the broker back          | the entry is never quarantined, and the storefront shows the offering once the broker returns                                                                                      |

**Against a cluster** (#704), the same suite runs with `FLEET_TARGET=cluster`,
which `e2e.env` sets beside `E2E_PROFILE=live`:

```sh
pnpm run dev-ports:free                      # the forwards take the canonical ports
pnpm run infra:forward -- --target lab       # or gcp; holds the forwards until Ctrl-C
# in another shell:
set -a; . infra/.overlay/lab/e2e.env; set +a
pnpm nx e2e fleet-e2e
```

`infra:forward` holds a `kubectl port-forward` per service on its own port, and
one for the broker's management API on `15672`. It writes what the pass needs
to `e2e.env`: the fleet token, the broker's credentials, `EDGE_URL` pointed at
realtime-service, and either Mailpit (lab) or the Atlas `operator` user's
URI (cloud, from an address in `operator_cidrs`). The profile leaves out
`runner-kill`, `restart` and `fanout`, which kill local processes by port.
The tests that read a mail's content run only where there is a mailbox, so in
the cloud they report skipped, and a real inbox is checked by hand.

A `kubectl port-forward` holds one pod, so each forward is dialled again
whenever it exits: `broker-outage` restarts the broker mid-pass, and without
the re-dial every later spec reading the management API failed with `other
side closed`. The pass consumes its data as it does locally — the sale-unit
race publishes the hardware store's drafts — so a second pass on the same
cluster needs fresh data, not a rerun.

**The first measured data point** (2026-11-04, one laptop, the whole fleet in
`dev`): the suite runs in about a minute. realtime-service held fifty streams at
198 → 229 MB RSS and 5 → 56 TCP sockets; thirty streams drained 88 ms after
SIGTERM with thirty distinct retries between 1.0 and 4.8 s, the service down
0.7 s; a `flow.completed` reached its holder 3 ms after it was written.

Each of those numbers was much worse before the pass, and what it found is
recorded where it belongs — the SSE drain and the flow push in ADR 0072, the
throttling in entifix ADR 0014 and ADR 0067, the masked write conflict in
ADR 0064, the access-token lifetime in ADR 0004.

⚠️ **`dev-runner` waits for config-service before it starts.** A runner booted
on a cold fleet ran out of `loadRemoteConfiguration`'s twenty-second window while
config-service was still seeding, and `node --watch` then waits for a file
change, not a retry — so it came up only when a rebuild happened to touch it.
The target now curls `GET :3190/api/health/ready` first, with a three-second
deadline per attempt: one without it hung on a half-open socket.

### Staging the demo

A fresh lab holds a catalog and no history: no order, no buyer, no balance,
no request. `pnpm run demo:stage` puts on it every moment the demo script
starts from ([ADR 0095](adr/0095-the-demo-script-is-a-register-and-a-live-spec-walks-it.md)),
through the fleet's own routes and flows only:

```sh
pnpm run back-office:dev:reset    # then, once every port answers:
pnpm run demo:stage               # ~12 minutes, mostly the simulated courier
# the script, walked against what it staged:
E2E_PROFILE=live pnpm exec playwright test -c apps/back-office-app-e2e/playwright.config.ts demo.live
E2E_PROFILE=live pnpm exec playwright test -c apps/marketplace-app-e2e/playwright.config.ts demo.live
```

It runs as `@r10c/fleet-e2e:demo-stage`, a Vitest file excluded from the
suite's own run. Katherine's invitations are read from Mailpit, so on a
fleet with no mailbox her link and the sale on her account are skipped. Every flow starts under a key named for its moment and every
receipt's nonce derives from the same name (`demoKey`, `demoNonce` in
`@r10c/utils-ts-fleet`), so **a second run finds each moment and changes
nothing**. It honours `FLEET_TARGET=cluster` like the live pass, which makes
it the seed step of the cloud demo environment.

The script itself is `DEMO_SCRIPTS` in `tools/capabilities/src/demo-scripts.ts`,
rendered per vertical at `/es/demo/<vertical>/` on the documentation site with
each store's sample sheets. Each walk is a `demo.live.spec.ts` that opens every
scripted step's screen at its staged moment and asserts the verb is offered;
it clicks nothing through, so it runs any number of times after one stage.

⚠️ **Run the walks with `playwright test`, not `pnpm nx e2e`, while the fleet
runs.** The Nx target
first builds the app and every library under it, fifty-odd tasks; the one time
it ran beside a `dev` fleet it left every service of that fleet down, and the
walk signed in against no auth-service (`?error=providerUnavailable`). Playwright alone
reuses the servers `dev` started.

**The backup recordings** (#708) are the same walks, filmed. `DEMO_RECORD=1`
turns every walked step into a 1280×720 video, one folder per step, under
`dist/demo-recordings/<app>/` (`withDemoRecording` in
`@r10c/capabilities/demo-recording`). A presenter whose network fails plays
the step instead of clicking it, so record after a stage, on the machine that
presents. A walk opens each step's screen at its staged moment and clicks
nothing through, so a recording shows where the presenter would click, not the
click. Each run replaces its app's folder, so record both walks last:

```sh
DEMO_RECORD=1 E2E_PROFILE=live pnpm exec playwright test -c apps/back-office-app-e2e/playwright.config.ts demo.live crossing.live
DEMO_RECORD=1 E2E_PROFILE=live pnpm exec playwright test -c apps/marketplace-app-e2e/playwright.config.ts demo.live
```

⚠️ **The demo needs no network if it runs on the lab.** The whole fleet, the
identity provider, the mailbox and the sample media are local; only the
cloud environment is reached over the internet. The fallback order is: the
cloud fleet, then the laptop's lab (reset and staged the day before — a stage
takes about twelve minutes, so never on the day), then the recordings.

## Flows, fragments and the checks that hold them

A step a flow takes is a **fragment**, declared by the domain that owns it in
`src/fragments/` and exported from its barrel; a **recipe** references
fragments by `id@n` string, and the catalog and recipes live in
`@r10c/shells-effect-flow-catalog`
([ADR 0065](adr/0065-use-case-resolution-and-the-routing-slip.md)). Six
checks keep them honest, and each fails the build:

- **Every combination composes.** `catalog.spec.ts` runs
  `enumerateCompositions` over each recipe × entitlement set × payment method ×
  one and two vendors; a refusal for anything but an unmet entitlement fails.
- **A contract change bumps its version.** `catalog-snapshot.json` holds each
  fragment's contract and fingerprint; a change without a new `id@n` fails the
  snapshot (`pnpm nx test @r10c/shells-effect-flow-catalog -- -u` rewrites it
  once the version is bumped).
- **Every call is declared on both ends.** `@r10c/slices` reads that snapshot
  and fails a fragment whose call or compensation is not in its participant's
  `exposedAPIs` and in the transaction slice's `dependantAPIs`.
- **Every variant runs its suite.** `@r10c/conventions` fails a
  `defineVariants(` with no spec beside it calling `forEachVariant(`.
- **A variant is chosen from verified facts.** `@r10c/conventions` fails a
  `When(` predicate that names the request, its body, params, query or input.
- **A step's body is flat, and its path names its keys.** A participant's
  crossing route reads the step's inputs — its pinned parameters and the keys
  it consumes — as a flat body (`readStepRecord` for a record), never an
  entity envelope; a fragment's path names a parameter after the key the step
  is given it under (`/api/reservation/:reservationId/conversion`), and the
  register compares a call to a route by shape.

A verb that starts a flow names its recipe on its `@useCase()`, and the cell's
route builder takes the shell's `MetadataCompositions`, so `$metadata` reports
the flow per caller and omits a verb the caller cannot reach.

## Code style

- Match the surrounding code: comment density, naming, and idiom. Comments
  explain **why**, not what.
- Run `pnpm nx lint <project> --fix` before pushing (import sort is enforced).
- After adding a cross-package dependency, run `pnpm nx sync` so tsconfig project
  references stay consistent (the typecheck target will otherwise complain the
  workspace is out of sync).
- Reuse `utils-ts-*` helpers rather than re-implementing array/date/object logic.

## Verifying a change

- Static: `pnpm nx affected -t lint,build,typecheck,test` (or `run-many` on the
  touched projects). Pre-commit runs the `lint,build` subset. CI is
  `change_validation.yml`, on every pull request, every push to `main` and by
  hand: `lint` and `test` beside `build,typecheck` (libraries once, then the
  applications fanned out), service and browser `e2e` apart, and the
  repository assertions unconditional and uncached. Only `Done` is required, so
  a new job belongs in its `needs`. The Nx cache travels between jobs and runs
  through GitHub alone, and a check that reads outside its own project must run
  `--skip-nx-cache` ([ADR 0074](adr/0074-change-validation-and-the-cache-it-may-trust.md)).
- Coverage: `pnpm nx run-many -t test --coverage` — every `packages/*` project
  must stay at 100%.
- Runtime: bring up `infra/local`, then `pnpm nx run <service>:dev` and exercise
  the routes (`/api/health`, `/api/config`, the entity routes). For frontends,
  drive the `/catalog/*` pages.
- The storefront's first-load budget: `pnpm nx run @r10c/marketplace-app:bundle-budget`
  (builds first; CI runs it with the app build) — FRONTEND.md → "The
  first-load budget".
- UX numbers: `pnpm nx run @r10c/ux-capture:measure` — the measurement the UX
  programme's Batch 0 took and #566 compares against, committed so the after
  pass is the same measurement. `static` counts raw colours, inline styles and
  off-scale values in the apps, the Next shells and the react/next cells
  (rules 0 / 0 / ≤ 5); `cwv` measures the storefront's LCP, CLS, TTFB and
  first-load bytes on a Pixel 7 profile at 4× CPU, 1.6 Mbps and 150ms RTT, and
  walks a checkout counting its taps (≤ 4) and naming its fields; `capture`
  screenshots both apps at 390 and 1280 and counts the back office's raw-id
  cells, its lists that must be tables at 1280, and the loads one headless page
  load makes in 12 seconds. Run `cwv` and `capture` against production builds
  (`next build` + `next start`): `next dev` reloads itself under a headless
  browser. `capture` reads the back office signed in as Alan through the
  real hosted login, so the lab's Zitadel must be up; what it writes lands in
  `tools/ux-capture/out/`, which is not committed.

## Keeping the documentation true

Documentation drifts because nothing fails when it does. Two mechanisms make
parts of it fail, split by what a machine can actually know.

**Generated — `tools/sync-docs.mjs`.** Six blocks are written from source and
must not be edited by hand:

| Block            | In                              | Source                                  |
| ---------------- | ------------------------------- | --------------------------------------- |
| `ports-infra`    | `docs/_shared/ports.md`         | `infra/local/lib.sh`                    |
| `store-register` | `docs/_shared/planes.md`        | `tools/slices/`                         |
| `slice-register` | `docs/BUSINESS-ARCHITECTURE.md` | `tools/slices/`                         |
| `capability-map` | `docs/BUSINESS-ARCHITECTURE.md` | `tools/capabilities/` + `tools/slices/` |
| `adr-index`      | `docs/adr/README.md`            | the ADR files                           |
| `adr-triggers`   | `CLAUDE.md`                     | the ADR files                           |

`capability-map` is the ODA column of the capability map: its source is the
domain table in `tools/capabilities/src/domains.ts`, the same table
`@r10c/capabilities` checks every use case's `oda` against (ADR 0080 §4).

Each sits between `<!-- docs:begin <name> -->` and `<!-- docs:end <name> -->`.
Change the source, run `node tools/sync-docs.mjs`, stage the result.

```sh
node tools/sync-docs.mjs           # rewrite the blocks
node tools/sync-docs.mjs --check   # fail if any is stale (pre-commit + CI)
```

Output is Prettier-formatted before it is written, because `lint-staged`
formats markdown on commit and a generator emitting its own table alignment
would be reformatted immediately — `--check` would then never pass again.

**Asserted — `@r10c/docs-check`.** Everything else stays hand-written prose, and
the checks assert that the identifiers inside it still exist:

```sh
pnpm nx test @r10c/docs-check
```

It holds relative links and heading anchors, the router tables in `CLAUDE.md`
and `README.md`, every entity name the business docs use, every tag dimension in
`nx.tags`, the fleet ports (`ALL_PORTS` ↔ the port table ↔ what each app binds),
**ADR supersession symmetry** — a record claiming to supersede another must
leave the reciprocal `- Revised:` line on the record it overrode — and the
`- Area:` / `- Read when:` headers every record needs to appear in the router's
decision index. Both jobs are
**unconditional** in CI for the same reason the i18n catalog check is: a
documentation claim is everyone's problem, not the affected projects'.

A third, **advisory** check (`tools/docs/staleness.mjs`) reports code that
changed without its documentation being touched, into the PR's job summary. It
never blocks — it can only see that a doc was not edited, not that it is wrong,
and a blocking version would teach everyone to make a trivial edit to whatever
file it names.

## The documentation site

`apps/docs-site` publishes the contract (ADR 0025's third artifact) as a
static site, built on `@entifix/docs-engine`. **Nothing on it is written by
hand**: each page is derived at build time from what the build already checks.

| Section               | Derived from                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| One page per use case | `tools/capabilities/` (`CAPABILITIES`, `DOMAINS`), titled from the verb's catalog copy (ADR 0080 §7) |
| Four audience doors   | the same entries, filtered and columned per reader (Q24)                                             |
| Services              | `tools/slices/` and `FLEET`, plus each deployment's own `nx.tags` (#653)                             |
| Stores and the map    | `tools/slices/`: plane, partitioning, truth and the single writer (#657)                             |
| A use case's map      | each domain package's own `@entity`/`@accessor` metadata (#656)                                      |
| Flows                 | the recipes, composed by `@r10c/docs-reference` and laid out by ELK (#687)                           |
| APIs, `/openapi/`     | each service's OpenAPI document, built by `@r10c/docs-reference` (#654)                              |
| `/ui/`                | `@r10c/storefront-storybook`'s build, copied in                                                      |

It is exported twice, `/es/…` and `/en/…`, one engine site per language, and
Pagefind splits its index by `<html lang>`. Its own words are the `docs` block
of the `app` catalog in `@r10c/business-ts-i18n`; a register entry whose verb
has no catalog copy fails the build rather than render an id as a heading.

The entity map reads metadata from the domain packages themselves, so **a new
domain package is added to `apps/docs-site/src/content/entity-graph.ts`** and to
the site's dependencies; its spec compares the graph with the entities
`tools/slices` finds in source and fails otherwise. A relation that crosses a
store is drawn dashed and called an id, whatever its member is named. An id list
with no `references` in its metadata is not drawn, because nothing declares it.

**What the site may not import, `tools/docs-reference` writes.** The recipes
and every service's endpoints live in shells, and `layer:docs` reaches no shell.
So `pnpm nx run @r10c/docs-reference:generate` — a dependency of the site's
`build`, `dev` and `test` — writes two gitignored things under
`tools/docs-reference/out/`, and the site reads them from disk:

- `flow-catalog.json` — six scenarios (four ways to buy, a delivery, a
  cancellation), each composed by `compose` exactly as the coordinator composes
  it, and laid out by `elkjs` at that moment. The site draws each one twice
  from one placement: a static SVG that needs no script, and a React Flow
  canvas a reader may open once the page has hydrated, with its attribution
  kept. A step's caption is the `docs.flows.steps` copy under the step's name
  in the slip, so a new step without copy fails the build.
- `openapi/<deployment>.json` — what `serviceOpenApi` from
  `@entifix/service-shell` builds: the assembly `makeServerLayer` serves, so a
  page is the document the service answers at `$openapi`, with no server and no
  network. Read-only; `finish.mjs` copies the files to `/openapi/`.

The generator is the one project tagged `scope:docs`, the host scope that may
reach every domain scope. Its spec holds its service table to the slice register
and to each service's `main.ts`, and holds each document's operations to the
endpoints the service declares. Under plain `node` it needs `resolve-dist.mjs`
beside it, because the libraries' `dist` keeps bundler-style directory imports.

```sh
pnpm nx build @r10c/docs-site          # next build, Storybook into out/ui, Pagefind, link check
pnpm nx run @r10c/docs-site:serve-static   # out/ as a static host serves it, :3220
pnpm nx run @r10c/docs-site:dev        # next dev on :3220
```

⚠️ **Three facts that look like mistakes.** It is tagged `layer:docs`, not
`layer:app`: an app may not import `tools/capabilities` or `tools/slices`, and
the site exists to read them, so the registers carry `contract:register` and
`layer:docs` may reach only that, `business` and `utils`
([Module boundaries](#module-boundaries)). It builds with **webpack**, not
Turbopack: the registers are workspace TypeScript with `.js` specifiers, and
Turbopack silently drops their `export * from './x.js'` re-exports where
webpack's `extensionAlias` resolves them. And its Change Validation job runs
**every time, uncached** (ADR 0074), because a deployment's `package.json` is
read from disk and no graph edge points at it — an affected-only build could
publish a site that disagrees with the tree. `finish.mjs` fails the build on any
internal link or asset that names no file in `out/`.

## Where knowledge goes

Four artifacts, one job each. Putting a fact in the wrong one is how it stops
being true without anything failing. The decision is
[ADR 0025](adr/0025-where-planning-and-business-knowledge-live.md).

| Artifact                                     | Answers                         | Enforced by              |
| -------------------------------------------- | ------------------------------- | ------------------------ |
| **Notion** — the `r10c` space                | how the business actually works | nothing; deliberately    |
| **ADR** — `docs/adr/`                        | what we decided, and why        | `@r10c/docs-check`       |
| `BUSINESS-ARCHITECTURE.md` + `tools/slices/` | what the contract is            | `@r10c/slices`           |
| **GitHub issue** under a milestone           | what is next, and is it done    | the milestone's own test |

The flow is one direction: a process question goes to **Notion**; the moment it
forces a modelling call, that call becomes an **ADR** in the same session; the
consequence lands in the **register**; the work becomes an **issue** that cites
all three and duplicates none of them.

```
Persist a certified DTE against a ProductOrder
  Milestone:  M4 — Pay for it
  Labels:     order, fiscal, build
  Why:        Notion → 30 · Mercados / Guatemala / Fiscal · SAT-FEL
  Decision:   ADR 00XX — who issues the DTE
  Contract:   order-management, `order` store; FiscalCertifierPort
```

**Business processes do not go in `docs/`.** The checked corpus is `docs/*.md`
flat files (`tools/docs/src/corpus.ts`), so a subdirectory is unchecked; and a
top-level file inherits the check that every backticked `CapWord` must resolve
to a real identifier — which a document about Guatemalan tax law cannot satisfy
and should not have to. The inverse also holds: the domain map does **not** get
copied into Notion, because `pnpm nx test @r10c/slices` already enforces it and
a copy would not.

**Business milestones are slice promotions**, which is what makes "done" a test
rather than a judgement. Two milestones promote nothing and say so:

| Milestone                     | Completes when                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| **M1 — Publish a catalog**    | `catalog.published` fills `published-catalog`; the storefront's fixture repository is deleted |
| **M2 — Stock is real**        | the `stock` slice is `active`                                                                 |
| **M3 — Buy something**        | the `order` slice is `active`                                                                 |
| **M4 — Pay for it**           | the `payment` slice is `active`                                                               |
| **M5 — Sell at the counter**  | the `sales` slice is `active`                                                                 |
| **M6 — Pay the vendor**       | the `settlement` slice is `active`                                                            |
| **M0 — Platform foundations** | M1 can be built without inventing a new control                                               |
| **Backlog**                   | never — it holds triaged work deliberately outside v1                                         |

Labels carry four independent axes, and mixing them is what makes a label set
stop meaning anything:

| Axis      | Values                                                                              | Says                                                                                     |
| --------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| domain    | `catalog`, `stock`, `order`, `payment`, `settlement`, `sales`, `fiscal`, `delivery` | simultaneously the package, the permission namespace and the `@entity({ domain })` value |
| work type | `spec`, `design`, `build`, `adopt`                                                  | what the issue produces, and therefore what closes it                                    |
| order     | `wave-1`…`wave-4`                                                                   | the tie-break between issues that block each other not at all                            |
| origin    | `found-during-work`                                                                 | discovered rather than planned — **never** a priority                                    |

A `spec` closes when its ADR is Accepted, a `design` when its Storybook stories
render, a `build` when its tests pass, and an `adopt` when the path it replaced
is deleted. `adopt` is the one that gets skipped, and skipping it is how a
mechanism ships with nothing using it.

### Work found while doing other work

> A bug or debt that **blocks planned work becomes a `blocked_by` on it** — it
> surfaces on its own, because the planned issue cannot start. One that **blocks
> nothing goes to Backlog**, and by that definition it is not urgent.

The dependency graph is the priority mechanism, so there is no priority field to
keep true. **An issue with no milestone is untriaged — a defect, not a state**,
which is what makes the leak visible:

```sh
gh issue list --state open --label bug                    # always, ignoring wave order
gh issue list --state open --label wave-1 --search 'no:blocked-by'
gh issue list --state open --search 'no:milestone'        # must return nothing
```

Hierarchy, dependency and type live on the issue: a tracking issue's progress is
computed from its sub-issues rather than from a checklist someone edits, and
"what can start today" is a query. See
[ADR 0025](adr/0025-where-planning-and-business-knowledge-live.md) for why this
is issues rather than a board, and for what would reopen that.

**The repository is public today.** Making it private later detaches existing
forks and leaves them public, so nothing un-publishes a commit that was public
when it was made. Public law and our own mechanism are committable; commission
rates, named pilot vendors and negotiated courier terms are Notion-only.

## Dependency updates

Two mechanisms own the dependency tree, and they must not overlap.

**Nx owns the toolchain.** `pnpm nx migrate latest` bumps `nx` together with
every package the `@nx/*` plugins pin — the authoritative list is the
`packageJsonUpdates` block in each `node_modules/@nx/*/migrations.json`, and it
currently covers `typescript`, `@swc/*`, `@swc-node/*`, `verdaccio`,
`typescript-eslint`, `@typescript-eslint/*`, `vite`, `vitest`, `@vitest/*`,
`next`, `eslint-config-next` and `webpack*`. It moves them to a combination Nx
has tested and writes any codemods into `migrations.json`. `.github/dependabot.yml`
**ignores** all of them, so `nx migrate` is the only thing that moves them.

That ignore list is not tidiness. Dependabot raised `typescript` 6.0.3 → 7.0.2 on
its own, and TypeScript 7 — the Go-native rewrite — no longer exposes
`ts.readConfigFile`, `ts.ScriptTarget` or `ts.ModifierFlags`, all of which Nx
calls while building the project graph. The graph never built, so every `nx`
command in CI failed and the 54 healthy updates grouped alongside it were
unreachable.

**Dependabot owns everything else**, weekly, with majors excluded from both
groups (`update-types: ['minor', 'patch']`). A major therefore arrives as its own
PR, where a red check names the package instead of hiding behind a group that
cannot be bisected. Two families are grouped so they can never be split:
`effect` + `@effect/*` (every `@effect/*` package is released alongside, and
peers on, the matching `effect`) and `react` + `react-dom` + their `@types`.

**Never merge a Dependabot lockfile as-is.** This is the rule that keeps the
tree coherent, and there is no mechanism standing behind it — it rewrites
`pnpm-lock.yaml` surgically rather than resolving it, so it can produce a lock
`pnpm install` would never emit. In one PR the `@entifix/testing-unit`
importer, whose optional peer is `react: '*'`, kept
`react-dom@19.2.8(react@19.2.7)` and React threw `Incompatible React versions`
at test time. Check out the branch, run `pnpm install`, and commit the
regenerated lock; pnpm resolves that same `'*'` peer to the matching version
every time.

A `pnpm-workspace.yaml` `overrides` block pinning react to the root spec was
tried and reverted. The `$name` form that makes such a pin follow a Dependabot
bump is deprecated in pnpm 11, and the deprecation warning prints to **stdout**
— which put `[WARN] …` in front of the JSON the CI `initialize` job parses with
`jq`, failing both matrices before they produced a job. A literal version
instead would pin react back on every bump, and pnpm's suggested replacement,
a catalog, has open Dependabot bugs of exactly the kind being defended against
([dependabot-core#14339](https://github.com/dependabot/dependabot-core/issues/14339)).
The `react` group plus regenerating the lock covers it without a mechanism that
can break the build.

**entifix moves by the catalog, as one group.** Every `@entifix/*` dependency
is written `catalog:`, and the version lives once, in `pnpm-workspace.yaml`.
Dependabot's `entifix` group bumps all 25 together, which matters beyond
tidiness: [dependabot-core#14339](https://github.com/dependabot/dependabot-core/issues/14339)
drops the catalog entries an update does not touch from the lock it writes, and
a group that touches every entry leaves none to drop. The lock is regenerated
before merge like any other.

**What entifix pins moves with entifix.** An `effect` minor or major, and the
drivers entifix pins exactly (`mongodb`, `amqplib`, `jose`), are held out of
Dependabot here: a second copy beside the one entifix was built against breaks
the seam between them, at the type level for a driver and at run time for
effect. They arrive in the PR that adopts the entifix release built on them —
which for effect 4.1 has not happened: entifix holds the 4.0 line because
4.1's cluster engine resumes a signalled wait late (#496). A patch on that
line is the one effect move that comes here directly, because entifix peers on
a caret: the Dependabot effect group carries the family and the catalog entry
the `@effect/platform-node-shared` override reads, as one PR.

**A datastore driver major is not something CI can clear.** The e2e job runs
`E2E_PROFILE: mock`, which replaces Redis, Mongo, RabbitMQ and config-service at
the transport boundary, so a green check says nothing about `ioredis`, `mongodb`,
`amqplib` or `@effect/sql-pg`. Those need a `live` run — see
[E2E and `E2E_PROFILE`](#e2e-and-e2e_profile).

## Commits & PRs

- **Conventional Commits with Nx scopes** (`@commitlint/config-nx-scopes`) — the
  scope is the project name: `feat(@entifix/mongo): add filter translator`.
  Enforced by commitlint.
- `.husky/pre-commit` runs `lint-staged`, then `node tools/sync-docs.mjs --check`,
  then `pnpm nx affected -t lint,build --base=origin/main` (it `git fetch`es
  first, so origin must be reachable).
- `.husky/post-commit` runs `graphify update .` to keep the local knowledge graph
  in step. Pure AST, no API key, and it can never fail a commit. The semantic
  pass that re-reads documentation is LLM-backed and deliberately **not** here.
- Branch off `main`; keep changes within the layer boundaries.
- Do **not** add AI/tool co-author trailers or "generated with" lines to commits,
  PRs, or docs. This is **checked**, not merely stated: `commitlint.config.mjs`
  refuses the commit, `@r10c/conventions` refuses the committed file, and a CI
  step refuses the pull-request body — the one surface no git hook can see. All
  three call the same predicate, `tools/conventions/attribution.mjs`. It became
  a check because as prose it was skipped on 5 of the last 40 merged pull
  requests and 6 of the last 60 commits
  ([ADR 0046](adr/0046-conventions-are-checked-not-stated.md)).
