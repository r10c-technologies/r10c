# 97. An operator onboards a shop, and suspends one

- Status: Accepted
- Date: 2026-12-06
- Area: auth
- Revised: 2026-12-07 by [ADR 0012](0012-operator-cross-tenant-access.md) — a suspension also ends every operator crossing into the shop and revokes those sessions.
- Revised: 2026-12-08 — the coordinator reads a suspension through `GET /api/suspended-vendor`, since the served vendor read never names a suspended seller.
- Read when: opening a shop, changing its modules, or suspending one — three slices enforce a suspension

## Context

An `Organization` existed only if the seed wrote it. Nothing opened a shop,
granted it modules or invited its first admin, so the first merchant to say yes
would have meant editing the seed and resetting the lab. ADR 0011 recorded that
as "provisioning is not yet a use-case", and ADR 0096 kept provisioning "an
operator act through the seed".

`Organization.status` was declared (`active`, `suspended`, `archived`) and read
by nothing. A shop that stopped paying, or that a compliance problem had to
stop, could only be deleted — and an organization is what every order, ledger
line, payout and session names, so deleting one is not a thing a person does
on a Tuesday.

Three facts shaped the answer.

- **Who may sign up.** Self-service sign-up would need a vetting step, a
  billing relationship and an abuse story, and the January merchants are
  onboarded by hand. Onboarding is the operator's.
- **Who authenticates.** Zitadel does (ADR 0016): r10c holds no password, so
  "invite the first admin" means asking the instance to mail an invitation code
  to a human it holds, not mailing a link of our own.
- **Who reads the standing.** Three places act on a shop's standing — the
  sign-in that resolves a session's scope, the storefront that shows what it
  sells, and the coordinator that starts a checkout for it — and they live in
  three slices.

## Decision

### 1. Onboarding is one unit, then an invitation

`party-management:organization:onboard` (`OnboardOrganizationUC`, unbound) takes
a name, a slug, the modules and the first admin's address and name. Its store
writes, in **one** Mongo unit of the `auth` store: the organization (`active`,
`sampleStore: false`), its entitlement, and the admin's individual, vendor
party role and membership — the membership `isDefault` when it is their first.
The organization goes through `writeOrganization`, so it is stamped and
announced through the outbox in the same unit (ADR 0061).

The slug is the organization's address and the unique index on it decides a
race: the loser answers `409 slugTaken`. A module the platform does not sell
answers `400 unknownModule` — `MODULES` stays the one list (ADR 0096).

An address that already has an account is **adopted**, never duplicated: one
person may run two shops. An adopted account must already hold the `admin`
role, or the onboarding answers `409 inviteeHoldsAnotherRole` — a buyer's
account does not become a shop's admin by being named.

After the unit commits, the handler provisions the human at the provider and
asks for an invitation code (`createInviteCode`, entifix 0.24.1), in that
order and without a saga, the shape `createUser` already has (ADR 0016). A
provider that fails then leaves a shop whose admin was not invited:
`invite-admin` on the same address re-sends it and is the repair. The
invitation is Zitadel's mail, so in the lab it lands in Mailpit. An admin who
already set their credentials — a person given a second shop — is sent
nothing: the instance declines to invite an initialized user, and the answer
says `invitation: 'already-active'` rather than failing a shop that was opened.

### 2. The lifecycle is four verbs on the record

| Verb               | From        | To          | Also                                    |
| ------------------ | ----------- | ----------- | --------------------------------------- |
| `set-entitlements` | `active`    | `active`    | members' sessions end                   |
| `suspend`          | `active`    | `suspended` | the reason is kept; sessions end        |
| `reinstate`        | `suspended` | `active`    | the reason is cleared                   |
| `invite-admin`     | `active`    | `active`    | `already-member` re-sends, adds nothing |

Each is `<domain>:organization:<verb>`, granted to `super-admin` by name — the
wildcard does not satisfy the grant check. Each move is one conditional write on
the status it leaves, answering `409 organizationNotTransitionable` otherwise.
The three that change what the storefront or a session sees bump the
organization's stamp, so the announcement carries the change immediately rather
than at the next boot walk; `invite-admin` changes neither and announces
nothing. Nothing is deleted: `archived`
stays unreached.

A member's open sessions are revoked on `suspend` and on `set-entitlements`,
because a refresh re-signs the claims it started with and a token minted before
the change would otherwise carry the old ceiling until it expired (ADR 0037).
The revocation runs after the status is committed and cannot share its
transaction, so a refresh also asks whether the session's membership is still
live — `isMember`, three point reads, never a re-resolution of the claims — and ends a session in a
shop that is suspended, or that it no longer belongs to. A revocation that
failed is therefore made good within one access token's lifetime, and the
operator need not suspend again (which the verb, legal from `active` only,
would refuse).

### 3. A suspension is enforced where each fact is read

- **Sign-in.** The session-scope resolver skips memberships of a suspended
  organization, and of an archived one, which the storefront hides alike. Someone whose every membership is suspended is refused
  `403 organizationSuspended`; someone with another shop signs in to that one.
- **Storefront.** The announcement carries `suspended`, the vendor projection
  holds it, and every published offering carries its seller's standing as
  `vendorSuspended`. The public offering read keeps every caller within
  `vendorSuspended == false` through entifix's `where` — a predicate conjoined
  onto every read and count for every caller, anonymous ones included, which a
  narrowing is not. The projection keeps the records for the reinstatement; a
  product or seller page answers `404`.
- **Checkout.** The coordinator refuses a basket naming a suspended seller
  `vendorSuspended`. The served vendor read keeps every caller within
  `suspended == false` as the offering read does, so the coordinator cannot
  learn a suspension from the seller it already verifies (ADR 0066): it asks
  `GET /api/suspended-vendor?ids=`, which answers which of the sellers named
  are suspended, ids only, and nothing else. Payment's cash-on-delivery read
  finds no seller there, and treats one as taking no cash.

Marking the offerings crosses two stores of one slice, so the marketplace shell
composes it and each cell writes only its own collection. After every vendor
announcement it marks the seller's offerings with the standing the vendor
projection now holds; the catalog projector reads that standing before its
write and again after it, and marks the seller if the two differ. Whichever
write lands last therefore sees the other's, so the two converge in any
interleaving without a transaction across stores.

### 4. A new shop sells once its admin says who it is

An organization with no fiscal identity is not announced (ADR 0078 §6), so a
shop just onboarded is absent from the storefront until its admin states its
NIT. That is kept on purpose: a sale writes the seller's fiscal identity onto
the order, and a shop without one cannot be invoiced. The Organizaciones record
page shows what a shop still lacks — its fiscal identity, and, from the
settlement shell through the host (ADR 0077), whether it has commission terms
on file.

## Consequences

- The operator's back office has a _Definiciones › Organizaciones_ master: the
  list, the onboarding page, the four verbs and the readiness list. It is nav
  guarded by `party-management:organization:read`, which only `super-admin`
  holds, and never entitled.
- `organization.announced` grew a member, so its contract fingerprint moved and
  its one subscriber, marketplace, moved in the same change (ADR 0078 §3).
- An onboarding whose provider step fails is a shop with an admin who was never
  invited. That is visible (no invitation in Mailpit, an admin who never signed
  in) and repaired by `invite-admin`; it is not retried in-process (ADR 0064).
- A suspended shop's stock holds, shipments and receivables are untouched:
  suspension stops new business, it does not unwind the old.
- Not built: self-service sign-up, archiving, and a shop's own view of why it
  was suspended.
