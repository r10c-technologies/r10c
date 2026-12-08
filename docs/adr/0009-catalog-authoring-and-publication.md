# 9. Catalog authoring in the tenant plane, publication into a platform read model

- Status: Accepted
- Date: 2026-08-01
- Area: business
- Revised: 2026-12-07 by [ADR 0099](0099-an-operator-holds-a-published-offering.md) — moderation acts on the projection, and needs no crossing.
- Read when: publishing tenant-authored catalog data into the platform plane — publication replaces the projection wholesale
- Amended by: [ADR 0020](0020-stores-and-slices.md) — "two catalogs, one
  projection" is two **Stores**: `catalog` (tenant, system-of-record) and
  `published-catalog` (platform, `truth: projection-of:catalog`).
- Revised: 2026-08-12 by [ADR 0022](0022-v1-marketplace-module-boundaries.md) —
  trigger fired, and the projector is now named.
- Revised: 2026-09-07 by [ADR 0047](0047-authoring-an-offering-and-the-publish-verb.md) —
  "the publisher itself is not built" is now half false: the lifecycle
  transition exists, the emission does not.
- Revised: 2026-09-07 by [ADR 0048](0048-announcing-a-publication.md) — the
  other half is built. The projection runs on ADR 0028's outbox and ADR 0029's
  routed bus, **not** on the saga engine as stated below.

## Trigger

~~The first `ProductOffering` entity, or the first storefront page that must list
products from more than one vendor.~~ **Fired** on 2026-08-12: ADR 0022 landed
the `ProductOffering` entity, so this record is Accepted.

What that promotion does and does not mean: the _decisions_ below are in effect —
`published-catalog` is a declared store, its `truth` is `projection-of:catalog`,
and the two-shape split is built into the entity model.

Publication is built. A vendor authors an offering and moves it through this
lifecycle with the `publish`/`unpublish` verbs
([ADR 0047](0047-authoring-an-offering-and-the-publish-verb.md)), including the
republication-replaces-wholesale rule stated below; reaching `published` emits
`catalog.published` and the `marketplace` slice consumes it into the projection
([ADR 0048](0048-announcing-a-publication.md)).

## Context

Two decisions already made collide, and this record resolves the collision before
the entities land.

Vendors author their catalogs in **tenant** storage — one database per
organization ([ADR 0006](0006-multitenancy-planes-and-tenant-storage.md)). The
storefront is **platform**-scope: public, prerendered, read-heavy, with no
session and therefore no organization to resolve. A platform-plane reader cannot
read tenant storage, and giving it the ability would delete the isolation
property that made the plane split worth having.

So "the catalog" cannot be one thing.

## Decision

### Two catalogs, one projection

1. A vendor authors `ProductSpecification`, `ProductOffering` and
   `ProductOfferingPrice` in **its own** tenant storage
   (`product-configuration-management`).
2. **Publishing** projects the approved subset into the platform-scope
   `marketplace-catalog`, which is what the storefront queries.

⚠️ The projection runs on the **outbox and the routed bus**, not on the saga
engine. This record said otherwise, and it was written before either existed:
publication is a single-domain write that announces itself, so it needs
persist-before-publish
([ADR 0028](0028-the-transaction-id-is-the-clients-and-its-event-ships-with-the-write.md))
and a topic exchange
([ADR 0029](0029-the-event-envelope-and-a-routed-bus.md)) — not an
accept/execute split, a distributed lock, or compensation. The status write and
the outbox entry commit in one Mongo transaction; a relay carries the entry to
the broker; the consumer writes the projection
([ADR 0048](0048-announcing-a-publication.md)).

**The writer is the consumer, not the author.** `marketplace-admin` emits
`catalog.published`; the `marketplace` slice consumes it and writes
`published-catalog`. Both arrangements satisfy one-writer, and this one is chosen
because it means the public read host never opens a connection to tenant storage
at all — the isolation argument below becomes structural rather than a rule about
which query a route makes ([ADR 0022](0022-v1-marketplace-module-boundaries.md)).

Rejected: keeping the whole catalog in the platform plane and scoping only
vendor-private data (cost, pricing rules, stock). One catalog, no projection,
genuinely simpler — and it puts vendor catalog writes back on shared storage, so
isolation for the catalog specifically degrades to permission checks that can be
forgotten. The asymmetry would also be confusing: some vendor data isolated by
construction, some by discipline.

### A published record is a snapshot, not a reference

The projection copies rather than links: price, currency, terms, vendor identity,
title, media references, and the availability signal. It does not hold a pointer
into tenant storage.

Three reasons, in order of weight: a platform-plane reader **cannot** dereference
a tenant pointer without the isolation break this design exists to avoid; a buyer
must see the price that was published, not one edited mid-session; and the
storefront's read path becomes immune to a tenant's write load.

### Approval is a state on the tenant-side offering

`draft` → `pending-review` → `published` → `unpublished`. Publication is what
projects; unpublication removes the platform record. Republishing an already
published offering replaces the projection wholesale — the projection is derived
data and is never merged into.

Publication is vendor-initiated. Operator moderation acts on what was
published rather than on the tenant-side state: a hold is its own record in
the projection's store, which the projector re-reads on every apply, so it
needs no crossing ([ADR 0099](0099-an-operator-holds-a-published-offering.md)).

### Published data is eventually consistent, and that is correct

The storefront's availability badge is a **hint**. The checkout reservation is
the truth ([ADR 0010](0010-stock-ledger-reservations-and-concurrency.md)). A
buyer may see "in stock" for something that just sold out, and will be told
clearly at checkout.

> **Trap.** Do not fix the staleness by having the storefront call a tenant-plane
> service. That puts a per-request round trip on a prerendered public path, ends
> ISR, and still returns a value that is stale by the time the buyer clicks. The
> cheap hint and the authoritative check are the right pair.

## Consequences

- **Two shapes to keep honest.** A tenant-side offering and a published record
  are different entities with different fields. The projection is the only writer
  of the platform-side record.
- **A projection can drift or be lost**, so it must be rebuildable from tenant
  storage on demand. A rebuild walks every organization, which is the fan-out
  problem of [ADR 0011](0011-organization-provisioning-and-migrations.md).
- **Search and category browse are platform-plane queries**, so they are fast and
  cacheable without touching a tenant.
- **A vendor's edit is not immediately visible**, and vendors will notice.
  Publication needs to report its own state back to the authoring UI.
- **`marketplace-service` is the platform-plane read host.** It was deleted by
  [ADR 0021](0021-consolidating-the-fleet-into-five-deployments.md) for having no
  store, and rebuilt on `:3100` by
  [ADR 0022](0022-v1-marketplace-module-boundaries.md) — which is what gives it a
  router, and two stores to justify existing: `published-catalog` and the
  `catalog-reference` vocabulary the storefront classifies by.

## Follow-ups (deliberately out of scope)

- Scheduled publication and price-change effective dates.
- A search index as a second projection off the same events.
- Bulk publication and vendor catalog import.
