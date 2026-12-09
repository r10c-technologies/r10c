<!-- Single source imported by CLAUDE.md and docs/DEVELOPING.md. Edit here only. -->

Nx 24 monorepo with pnpm workspaces. Pinned toolchain: **Node 26.4**, **pnpm 11.9**
(see `engines` in the root `package.json`). Always use `pnpm` (never `npm`/`yarn`)
and run Nx via `pnpm nx …` (or `pnpm exec nx`). Project names are scoped
`@r10c/<name>`, but Nx accepts the unscoped suffix for most commands
(e.g. `marketplace-app`). The framework, `@entifix/*`, is **installed** from the
registry at one version (the `catalog:` in `pnpm-workspace.yaml`) — it is not a
project here, and it changes through the swap commands below.

```sh
# Dev, self-healing — the shortest path to a running app. Each `<app>:dev`
# walks the infra health ladder and fixes the broken rung (starts minikube,
# applies missing manifests, restarts a wedged pod), then starts the app.
# ~0.1s when everything is already up. One pair per frontend:
pnpm run mp:dev              # marketplace-app       :3000 (edge) → Next :3200
pnpm run back-office:dev     # back-office-app       :3001 (edge) → Next :3201
# ⚠️ Not both: the second frees the service ports the first started, and
# sign-in answers `providerUnavailable`. back-office:dev starts every service;
# for the storefront beside it, start its Next alone:
#   cd apps/marketplace-app && pnpm exec next dev -p 3200

# `<app>:dev:reset` recreates the datastores first — WIPES local
# Mongo/Postgres/Redis data (including every per-organization tenant database),
# which then re-seeds on service boot. The fix for stale-seed bugs, and the ONLY
# way a changed seed default reaches a machine that already has that row: the
# seed is `ON CONFLICT … DO NOTHING`, so it adds new keys but never rewrites an
# existing value.
pnpm run mp:dev:reset
pnpm run back-office:dev:reset
pnpm run demo:stage          # put every demo moment on a running lab, through
                             # its own flows; idempotent (ADR 0095)
pnpm run dev-infra:doctor    # read-only ladder view + the command that fixes it
pnpm run dev-ports:free      # kill leftover listeners on every fleet port (each
                             # dev target already frees its own port first) and
                             # remove the edge's container

# The edge (ADR 0072): Envoy in a container on 3000/3001, in front of Next on
# 3200/3201 and realtime-service on 3191. Every app's `dev` starts it; Docker
# must be running (minikube needs it anyway).
pnpm nx run @r10c/edge:serve        # alone, against apps started some other way
pnpm nx run @r10c/edge:free-ports   # remove the container, free 3000/3001
pnpm nx run @r10c/edge:generate     # re-render envoy.yaml + infra/cluster/edge/
                                    # after editing tools/edge/src/routes.ts

# The cluster (ADR 0083): nothing is applied before MVP-7. The fleet's
# workloads are rendered from FLEET and ORIGINS; each app builds an image,
# tagged :local and never pushed (infra/cluster/README.md).
pnpm nx run @r10c/cluster:generate  # re-render infra/cluster/fleet/
pnpm nx run order-service:container # docker build r10c/order-service:local

# Dev — unified convention for EVERY app/service (each starts its own deps)
pnpm nx run marketplace-app:dev            # :3000 (auto-starts marketplace-service
                                           #        AND marketplace-admin-service:
                                           #        the storefront reads only the
                                           #        former, but what fills its
                                           #        projection on a fresh lab is
                                           #        the rebuild walk in the latter;
                                           #        auth-service, whose
                                           #        announcements fill the
                                           #        sellers' names;
                                           #        realtime-service, the stream
                                           #        the edge routes to; and
                                           #        transaction-service, which
                                           #        a checkout starts on, with
                                           #        its participants stock-,
                                           #        order-, payment-,
                                           #        fulfilment- and
                                           #        sales-service — a signed-
                                           #        in buyer buys on account
                                           #        and reads Mi cuenta there)
pnpm nx run back-office-app:dev            # :3001 (catalog + system management +
                                           #        users + account, one origin;
                                           #        auto-starts admin-service,
                                           #        auth-service, config-service,
                                           #        marketplace-, stock-, sales-,
                                           #        settlement-, transaction-,
                                           #        realtime-, order-, payment-
                                           #        and fulfilment-service)
pnpm nx run config-service:dev             # :3190 (Postgres; runs ensure-infra first)
pnpm nx run marketplace-admin-service:dev  # :3101 (Mongo + RabbitMQ;
                                           #        +config-service)
pnpm nx run auth-service:dev               # :3102 (Mongo; +config-service)
pnpm nx run realtime-service:dev           # :3191 (Mongo + RabbitMQ; the push
                                           #        stream behind the edge)
pnpm nx run fulfilment-service:dev         # :3110 (Mongo + RabbitMQ; a vendor's
                                           #        shipments, per organization)

# A library edit reloads by itself while any app/service runs: every app `dev`
# starts the single root `watch-libs` watcher, which rebuilds the changed library
# into `dist` (~3-5s) for Turbopack to pick up. Run it alone against an app you
# started some other way:
pnpm nx run @r10c/source:watch-libs

# The documentation site (static, :3220; DEVELOPING.md → "The documentation site")
pnpm nx build @r10c/docs-site              # export + Storybook at /ui + Pagefind + link check
pnpm nx run @r10c/docs-site:serve-static   # serve out/ as a static host would

# Build / typecheck / lint / test a single project
pnpm nx build <project>       # libs: @nx/js:swc, per-file .js — never a bundler
                              # a declaration error fails a library build — no
                              # library may set skipTypeCheck (@r10c/conventions)
pnpm nx typecheck <project>   # tsc --build, emits the .d.ts alongside swc's .js
pnpm nx lint <project>                        # add --fix to autofix (import sort etc.)
pnpm nx test <project>                        # all tests in the project
pnpm nx test <project> -- <pattern>           # single test by name/file
pnpm nx test <project> -- --watch
pnpm nx test <project> --coverage             # every packages/* project is gated at 100%

# E2E (Playwright for Next apps, Vitest for services).
# E2E_PROFILE=mock is the DEFAULT and hermetic — no infra, runs on every PR.
pnpm nx e2e back-office-app-e2e
pnpm nx e2e marketplace-admin-service-e2e
# The same journeys against real infrastructure (start the service first):
E2E_PROFILE=live MARKETPLACE_ADMIN_SERVICE_URL=http://localhost:3101 \
  pnpm nx e2e back-office-app-e2e

# Affected-only (what the pre-commit hook runs against origin/main)
pnpm nx affected -t lint,build,test
pnpm nx affected -t lint,build --base=origin/main --head=HEAD

# Everything / explore the graph
pnpm nx run-many -t build
pnpm nx run-many -t typecheck
pnpm nx show projects
pnpm nx show project <project>
pnpm nx graph
pnpm nx sync                 # sync tsconfig project references after adding deps
pnpm nx local-registry       # verdaccio, for testing publishes

# Working on entifix: this checkout's own clone in .entifix/, synced over the
# release while you save. See DEVELOPING.md → "Working on entifix from r10c".
pnpm run entifix:checkout    # clone (gitignored) + install
pnpm run entifix:local       # build, sync, rebuild on save — until Ctrl-C
pnpm run entifix:status      # release, or what is synced and from which commit
pnpm run entifix:registry    # put the release back; a commit is refused until then

# Toolchain upgrades. Nx pins typescript, @swc/*, typescript-eslint, vite,
# vitest, next and webpack* and bumps them as a set it has tested, with
# codemods; Dependabot ignores that list, so this command is the only way they
# move. Run it, read the generated migrations.json, then apply and delete it.
pnpm nx migrate latest
pnpm nx migrate --run-migrations
```
