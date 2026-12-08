# 99. An operator holds a published offering, and the hold is its own record

- Status: Accepted
- Date: 2026-12-07
- Area: business
- Read when: taking a product off the storefront — a hold is its own record, read inside every publication's write

## Context

Moderation was recorded as blocked three times. [ADR 0009](0009-catalog-authoring-and-publication.md)
said operator moderation reads tenant-side state and so needs the audited
crossing of [ADR 0012](0012-operator-cross-tenant-access.md);
[ADR 0012](0012-operator-cross-tenant-access.md) listed "moderation is blocked
until this lands"; [ADR 0022](0022-v1-marketplace-module-boundaries.md) §10
kept it out of v1. The crossing landed (#841). The operator could now open a
shop, read an offering and unpublish it in the vendor's name — and the vendor
could publish it again a minute later, because nothing remembered why it went.

Two facts shaped the answer.

- **What the platform objects to is what it shows.** A listing that breaks the
  rules is a fact about the storefront, the platform plane, not about the
  vendor's draft. Acting on the projection needs no tenant handle and no
  crossing.
- **The projection is replaced wholesale** (ADR 0009). A flag written onto a
  published offering is overwritten by the next publication, so it cannot be
  the only place a hold lives.

## Decision

### 1. A hold is an `OfferingHold`, in the `published-catalog` store

`marketplace-catalog` gains `OfferingHold`: the offering held and its name,
the vendor it belongs to, the operator's reason, and who held and released it
and when — `held`, then `released`, and never back. It lives beside the
projection it moderates, in `published-catalog`, written by marketplace-service.
The record is the audit; nothing else is written about it.

Holding is the record's create, `marketplace-catalog:offering-hold:write`;
releasing is its one verb, `release`, offered only on a hold in force. Both
are named on `super-admin` and granted to no shop role: a shop that could hold
an offering could hold a competitor's. A shop's `admin` reads its own holds
(`offering-hold:read`, narrowed to `vendorId`); an operator reads every one.

An offering is held once at a time: a partial unique key exists only while
the hold is in force, so two operators holding one offering leave one hold
(`offeringAlreadyHeld`), and two releases racing leave one release
(`holdNotInForce`). An offering not in the projection cannot be held
(`offeringNotListed`).

### 2. The projection carries `operatorHeld`, and the projector reads it in its own write

`PublishedOffering.operatorHeld` is server-owned and filterable. A hold or a
release writes it in the same unit of work as the hold record. The projector
reads whether the offering is held **inside the transaction that writes the
record**, from the holds kept beside the projection in the same store, never
from the publication — so a republish never clears a hold. A hold and a
publication racing both write the record, so the server aborts one and its
retry reads what the other committed; nothing marks the projection afterwards.

This is not the shape of a vendor's suspension (ADR 0097), which reads the
standing before and after the write and marks what moved: a suspension lives
in another store, which no transaction here can span. A hold lives in this
one.

The storefront's selling filter adds `operatorHeld eq false`, so a held
offering is gone from every listing, search and product page while its record
stays.

### 3. Checkout refuses a held offering

`GET /api/held-offering?ids=` answers which of the ids named are held, and
nothing else. The coordinator asks it for every checkout's offerings beside
the vendor facts, and checkout's refusal answers a held one `offeringHeld`
next to a suspended seller, before any step runs. A
cart filled before the hold therefore cannot buy past it.

### 4. The screens

The operator's **Moderación** screen is Operaciones (ADR 0033): the holds in
force, a form naming an offering from the storefront's own listing and the
reason, and `release`. The vendor sees "En revisión por la plataforma" on its
offering's page, with each hold and its reason.

## Consequences

- ADR 0009's "moderation needs the crossing", ADR 0012's "moderation is
  blocked" and ADR 0022 §10 no longer hold, and are corrected in place.
- `pending-review` on a tenant offering is still not gating. A hold acts on
  what is published, after the fact; vetting before publication would be a
  different decision about the vendor's own workflow.
- A held offering keeps its stock, prices and orders. Orders already placed
  are not touched; a hold is not a recall.
- Nothing is announced: no slice subscribes to a hold (ADR 0068).
