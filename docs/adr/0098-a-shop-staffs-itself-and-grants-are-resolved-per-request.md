# 98. A shop staffs itself, and its grants are resolved per request

- Status: Accepted
- Date: 2026-12-07
- Area: auth
- Read when: giving a shop's staff less than an admin, or adding a role — grants are resolved per request, never carried

## Context

[ADR 0007](0007-access-model-planes-roles-entitlements.md) decided a shop
defines its own roles, under two ceilings: a role may grant only what the
organization is provisioned for, and only what its author holds. Half of it
was built. `Role` and `Membership.roleIds` existed as seed rows; nothing served
them, nothing let a shop write one, and nothing turned a member's roles into a
grant. The token carried `[user.role]` alone, and the built-in `user` rung
grants a shop's whole day-to-day work. A cashier could not be narrower than
every other member of staff.

Three facts shaped the answer.

- **The rung is global, a shop's roles are not.** A person's platform rung
  (`buyer` … `super-admin`) is one value per account. A member's roles belong
  to the membership, in one shop; the same person may hold Cajero in one shop
  and nothing in another.
- **A token outlives an edit.** An access token lives 15 minutes and a session
  far longer (ADR 0004). Putting role ids, or their permissions, on the token
  would make a shop's edit wait for the next refresh, and a removed grant keep
  working until then.
- **Every service decides.** The guard, `$metadata` and every verb ask the
  fleet's one policy (ADR 0002); a second decision point for roles would be
  one more place to forget.

## Decision

### 1. A `staff` rung that grants only self-service

The ladder gains `staff` between `buyer` and `user`. It grants what every
signed-in person may do to their own account, and nothing of a shop's. What a
member of staff may do in their shop is exactly what their shop's roles grant
them. `user` and `admin` are unchanged, so no existing account loses anything.

### 2. A shop's role, under both ceilings

A shop's admin creates, names and deletes roles, and says what each grants
with the `set-permissions` verb. The generic save carries the stored
permissions across, so a form that never showed them cannot wipe them, and a
new role grants nothing until its permissions are set. Every write checks:

- the permissions are among `GRANTABLE_PERMISSIONS` — what a shop's role may
  grant at all, derived from `admin`'s grants less the administration of
  parties and access and the wildcard-only verbs (`roleGrantsUngrantable`);
- they are within the modules the shop holds, read live (ADR 0096);
- the author holds each one, decided by the same policy every service uses
  (`roleGrantsAboveActor`).

A role a membership holds cannot be deleted (`roleInUse`). A shop reads and
writes its own roles and memberships only; an operator reads every shop's.

### 3. Staff are invited, and assigned roles

`invite-staff` registers an account on the `staff` rung, makes it a member of
the shop holding the roles named, and mails the invitation — the same path
`invite-admin` takes. An account already on another rung is refused
(`inviteeHoldsAnotherRole`): admitting it as staff would demote it, and
admitting it at its own rung would grant more than the shop chose. Inviting
someone already on the staff sends the mail again and leaves their roles
alone: `assign-roles` is the one verb that changes which roles a member holds.
Another shop is answered `404` before its roles are looked at, and a role is
deleted or refused `roleInUse` only once it is the caller's own, so neither
answer tells one shop anything about another.

### 4. Grants are resolved per request, never carried

The token carries no role ids and no shop permissions. `entifix` gained an
optional `PrincipalGrantsTag` that the service shell resolves once per request
into `RequestPrincipal.grants`, and its policy permits on the rung's table
**or** a matching grant. So the guard, `$metadata` and each verb decide alike
([entifix ADR 0040](https://github.com/r10c-technologies/entifix/blob/v0.24.3/docs/adr/0040-grants-resolved-per-request.md)).

The fleet binds it in `fleetPolicyLayer`: for a non-buyer principal with an
organization and a party, an Effect `Cache` keyed by both, filled from
auth-service's `GET /api/member-grants`, which answers the union of the
member's roles' permissions **intersected with the shop's modules now**, so a
module withdrawn drops its grants at the next resolve. auth-service binds the
same resolver over its own store rather than calling itself.

- **Revocation latency is the cache's TTL**, `authz.memberGrantsTtlMs`
  (30 000, seeded), not the token's lifetime.
- **It fails closed.** A resolution that fails grants nothing, is logged once
  at the shell and is not cached, so the next request tries again. A lookup
  is abandoned past `authz.memberGrantsTimeoutMs` (2 000, seeded), so a hung
  auth-service costs a request its shop roles, never its answer.
- `GET /api/member-grants` is guarded by the fleet's own token, the credential
  every service already holds for its configuration read. What it answers is a
  list of permission names, no tenant record.

- A role's generic save renames it and never judges what it grants: a module
  the shop has since lost would otherwise lock the role against every edit.
  `set-permissions` runs both ceilings on what it writes, and the picker
  submits only what the shop is offered now, so the next permissions save
  drops what was withdrawn.

### 5. The back office reads what the session may do

`GET /api/auth/permissions` answers the caller's rung permissions and resolved
grants. The back office filters its navigation with it, once per request, and
like every nav filter it protects nothing.

## Consequences

- ADR 0007's "role names ride in the token" does not hold: nothing of a shop's
  rides in the token. That is the deviation, and the TTL is its price.
- Every seeded shop starts with three roles — Cajero, Bodega, Catálogo — and
  its admin holds none. The hardware store has a member of staff, Mary, holding
  Cajero; she sells at the till, and a price save is refused her `403`.
- The platform rung is still one per account. A person who is `admin` of one
  shop and staff in another is not expressible; it was not before either.
- An eventual per-shop rung would replace `staff`'s self-service-only grant by
  the membership's own; nothing here forecloses it.
