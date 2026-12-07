# 96. A shop sees its modules, and whether each is answering

- Status: Accepted
- Date: 2026-12-06
- Area: frontend
- Read when: adding a module, or showing a shop its modules — read live, never from the token
- Revised: 2026-12-06 by [ADR 0097](0097-an-operator-onboards-a-shop-and-suspends-one.md) — an operator sets a shop's modules with `set-entitlements` rather than through the seed, and its members' sessions end so the next carries them.

## Context

Discussion #606 asks that a shop see its modules and whether each one works.
Three facts stood in the way.

- **Nothing served entitlements.** They are rows in auth's `entitlement`
  collection, `domains` per organization, and reached the back office only as
  the access token's claim (ADR 0037). That claim is what the token said at
  sign-in: an organization provisioned for a module since then does not see it
  until it signs in again, and it is unverified in the browser — nav filtering
  only, never a decision (ADR 0002).
- **"Module" had no definition.** The word was used for an entitled domain, for
  a slice, and for a deployment, and ADR 0078 uses it for a new consumer that
  starts from a snapshot.
- **No screen reads without writing.** ADR 0033's fourth type, Consultas, had
  no screen yet.

## Decision

### 1. A module is an entitled domain that its slice deploys

`MODULES` in `@r10c/business-ts-authz-grants` lists the six domains an
organization can be provisioned for — catalog, stock, orders, sales, shipping
and settlement — each with the deployment that serves it. The seed provisions
the sample organizations from this list, so adding a module is one line.

The list is checked, not stated (ADR 0046). `@r10c/slices` fails when a
module's domain is not owned by an active slice deploying that service, and
when a tenant-plane store's domain is missing from the list: every per-tenant
store is something an organization has or lacks.

### 2. The list is read live, narrowed to the caller

auth-service serves `GET /api/entitlement` on
`access-management:entitlement:read`, granted to `admin`. It answers the
caller's **active** organization from the store, never from the token, and
takes no id: the read is narrowed to whoever asks (ADR 0053), so there is
nothing to name wrong. A session acting for no organization is answered
`404`.

### 3. Status is the module's readiness, probed server-side

The back office's Módulos screen, `/account/modules`, is the first Consultas
screen. For each module the organization has, its server probes the
deployment's `/api/health/ready` with a two-second timeout, all at once. A
module reads as **working**, **not answering**, or **not subscribed**. A probe
that fails is a status on its row, never an error page, because saying which
part is down is the screen's job. The browser never learns a service's
address.

The service origins belong to each domain's shell, so the host composes them
and passes them in. One shell never imports another (ADR 0077).

The screen sits in its own Consultas nav section, gated by the permission and
never `entitled` (ADR 0037): a shop has to see what it lacks.

### 4. Activation stays out

ADR 0078 §4's per-organization activation record belongs to a module that
consumes events. None exists yet, so the screen shows no activation date, and
no write is offered to the shop: provisioning is the operator's, through
`set-entitlements` (ADR 0097).

## Consequences

- An organization provisioned after sign-in sees the new module on this screen
  at once. The sidebar still filters on the token's claim until the next sign-in,
  which ADR 0037 accepts.
- The screen's latency is bounded by its slowest probe, at most two seconds.
- A module added to `MODULES` without a deployment that serves it fails the
  build, and so does a tenant store added without a module.
- The readiness probe says the process answers and its stores are reachable. It
  does not say the module's flows work end to end; that is the live specs' job.
