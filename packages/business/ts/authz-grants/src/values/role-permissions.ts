import { type Permission } from '@entifix/authz';

import { type Role } from './role-ladder';

/**
 * Entity domains referenced by the grant table. They mirror the `domain` passed
 * to `@entity()` in each business package — named here as constants so a domain
 * rename surfaces as one edit rather than as silently dead grants.
 */
export const CATALOG_DOMAIN = 'product-configuration-management';

/** The catalog records a person authors and saves: every one but the import. */
const CATALOG_AUTHORED = [
  'product-specification',
  'product-offering',
  'product-offering-price',
] as const;
export const CATALOG_REFERENCE_DOMAIN = 'catalog-reference';
export const SALES_DOMAIN = 'sales-management';
export const STOCK_DOMAIN = 'stock-management';
export const ORDER_DOMAIN = 'order-management';
export const PAYMENT_DOMAIN = 'payment-management';
export const SETTLEMENT_DOMAIN = 'settlement-management';
export const SHIPPING_ORDER_DOMAIN = 'shipping-order-management';
export const AUTHN_DOMAIN = 'authn';

/**
 * The grant table: what each role may do. This is the whole authorization
 * policy in v1 — deliberately static and readable, sitting behind the
 * `PolicyDecision` port so a richer engine can replace it without touching a
 * single call site.
 *
 * Grants are **derived at each consumer** rather than embedded in the access
 * token: the token carries only `roles`, so changing this table takes effect on
 * deploy instead of waiting out every issued token's lifetime.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  // ⚠️ **A storefront session, and nothing a vendor's staff may do** (ADR
  // 0093). Every grant here is over the buyer's own records: the services
  // narrow each read and write to the verified `partyId`, so the grant opens
  // the route and the scope decides what is behind it. No `*:read`, no
  // `sell`, no `record-payment` — those are `user`'s, the cashier's.
  buyer: [
    // The published catalog the storefront already shows anonymously.
    `${CATALOG_REFERENCE_DOMAIN}:*:read`,
    // Their own orders and receipts, narrowed to the orders they placed.
    `${ORDER_DOMAIN}:product-order:read`,
    `${ORDER_DOMAIN}:checkout-group:read`,
    // Opening one of those receipts from Mi cuenta: a one-time access link
    // for a group they placed, redeemed at once (#826, ADR 0076 §6).
    `${ORDER_DOMAIN}:checkout-group:open-receipt`,
    // Linking to a vendor's customer record with the vendor's invitation, and
    // ending it; reading their own accounts (ADR 0093 §3, §5).
    `${SALES_DOMAIN}:buyer-link:read`,
    `${SALES_DOMAIN}:buyer-link:redeem`,
    `${SALES_DOMAIN}:buyer-link:unlink`,
    // Self-service over their own sign-in, as every role holds.
    `${AUTHN_DOMAIN}:user-identity:sign-out-others`,
    `${AUTHN_DOMAIN}:user-device:sign-out-session`,
  ],
  // ⚠️ **Self-service and the public vocabulary, nothing else** (ADR 0098).
  // A staff member's work is granted by the roles its organization assigned
  // it, resolved per request; this rung is what is left when it holds none.
  staff: [
    // The brands and categories every catalog screen names; served to
    // anonymous storefront traffic anyway, and never grantable (ADR 0022).
    `${CATALOG_REFERENCE_DOMAIN}:*:read`,
    `${AUTHN_DOMAIN}:user-identity:sign-out-others`,
    `${AUTHN_DOMAIN}:user-device:sign-out-session`,
    `${AUTHN_DOMAIN}:user-identity:switch-organization`,
  ],
  // Reads the catalog in the admin app; no back-office of its own.
  user: [
    `${CATALOG_DOMAIN}:*:read`,
    `${CATALOG_REFERENCE_DOMAIN}:*:read`,
    // Seeing which counters exist, so a member of staff can be shown the one
    // they are standing at. Authoring them is an `admin` act.
    `${SALES_DOMAIN}:*:read`,
    // ⚠️ **Ringing up a sale is this role's job, not an administrative one.**
    // The verb sits on the channel rather than on the order because no role
    // holds `order-management:product-order:write` and none is coming — an
    // order is written by the checkout flow behind a crossing token. This is
    // the authority sales-service checks before presenting that token on a
    // seller's behalf (ADR 0056).
    `${SALES_DOMAIN}:sales-channel:sell`,
    // Taking a payment on a customer's account is the cashier's job, as the
    // sale on account it pays for is (ADR 0088 §5).
    `${SALES_DOMAIN}:customer:record-payment`,
    // So is handing a customer their statement, which goes only to the
    // address on file (ADR 0088 §9).
    `${SALES_DOMAIN}:customer:send-statement`,
    // And paying a customer's credit back in cash: the drawer gives back
    // what a payment or a return left in their favour (ADR 0089 §6).
    `${SALES_DOMAIN}:customer:refund-credit`,
    // Taking goods back over the counter is the cashier's too, as the sale
    // was (ADR 0089): the verb on the order, and reading the returns it made.
    `${ORDER_DOMAIN}:product-order:return`,
    `${ORDER_DOMAIN}:product-return:read`,
    // And deciding what a storefront buyer asked to return: accepting starts
    // the same return, declining tells the buyer why (ADR 0090 §3).
    `${ORDER_DOMAIN}:return-request:read`,
    `${ORDER_DOMAIN}:return-request:accept`,
    `${ORDER_DOMAIN}:return-request:decline`,
    // Confirming that a buyer paid a payment link, with its authorization
    // number — staff work at the counter, as `sell` is (ADR 0081). A verb on
    // the order rather than a `write`, narrowed to the vendor's own orders.
    `${ORDER_DOMAIN}:product-order:confirm-payment`,
    `${ORDER_DOMAIN}:product-order:attach-payment-evidence`,
    // A measured line adjusted before payment, for the buyer to accept
    // (ADR 0092 §2): staff work at the counter, on the vendor's own orders.
    `${ORDER_DOMAIN}:product-order:adjust-lines`,
    // Seeing what is in stock. Recording a movement is an `admin` act — see the
    // note there for why these are named per entity rather than wildcarded.
    `${STOCK_DOMAIN}:stock-item:read`,
    `${STOCK_DOMAIN}:stock-movement:read`,
    // Reading orders. `read` only, and there is deliberately no `write` for any
    // role: an order is written by the checkout flow behind a crossing token,
    // never by a person — see the note on `admin` below.
    `${ORDER_DOMAIN}:product-order:read`,
    // The buyer's checkout groups — their receipt across sellers. Narrowed to
    // the groups they placed, exactly as their orders are (ADR 0069).
    `${ORDER_DOMAIN}:checkout-group:read`,
    // ⚠️ **No `payment:read` here, and the omission is the point.**
    // `product-order:read` above is safe for this role because order-service
    // narrows the result to the caller's own records; payment-service cannot,
    // because a `Payment` carries no buyer and no vendor to key a scope on. An
    // unscoped grant would let any signed-in user read every payment on the
    // platform, so the grant waits for the scope
    // ([ADR 0054](../../../../../docs/adr/0054-capture-is-the-pivot-and-the-bus-carries-what-follows.md)).
    // Ending your **own** other sessions — the unbound sibling of
    // `revoke-sessions` below, which ends somebody else's. Every role holds it,
    // because signing yourself out everywhere is a security control the account
    // owner must always have rather than an administrative capability.
    //
    // ⚠️ It is therefore granted three times, once per role. `@r10c/slices`
    // only checks that a declared verb is granted *somewhere*, so a role added
    // later that omits this line loses self-service silently.
    `${AUTHN_DOMAIN}:user-identity:sign-out-others`,
    // Ending one of your own sessions, the row on the sessions screen. Held by
    // every role beside `sign-out-others`, for the same reason.
    `${AUTHN_DOMAIN}:user-device:sign-out-session`,
    // Moving your session to another organization you are a member of. Held
    // by every role: the membership is what decides, and a role with none has
    // nothing to switch to.
    `${AUTHN_DOMAIN}:user-identity:switch-organization`,
  ],
  // Catalog authoring plus user management, bounded by the role-assignment rule.
  admin: [
    `${CATALOG_DOMAIN}:*:read`,
    // Why the platform took one of the shop's offerings off the storefront,
    // narrowed to the shop's own holds (ADR 0099). Holding and releasing are
    // the operator's, through `super-admin`'s wildcard.
    'marketplace-catalog:offering-hold:read',
    // The records a vendor authors, ⚠️ **named per entity, deliberately not
    // `${CATALOG_DOMAIN}:*:write`**, for stock's reason below. The served
    // `$metadata` offers Save and Delete from these grants, so a wildcard
    // would offer them on a `CatalogImport` — a record only its verb writes,
    // whose routes are reads (ADR 0084) — and each would answer `404`.
    ...CATALOG_AUTHORED.flatMap(entity => [
      `${CATALOG_DOMAIN}:${entity}:write` as const,
      `${CATALOG_DOMAIN}:${entity}:delete` as const,
    ]),
    // Two use-case verbs on the vendor's own offering, not CRUD. Putting a
    // record in front of buyers and taking it down again are acts that a
    // generic `write` was standing in for; naming them is what lets the form
    // header offer them and a route guard say what it is guarding (ADR 0026).
    //
    // They are the **vendor's own**, which is why they sit here and not beside
    // `catalog-reference:*:retire` under `super-admin`: an offering belongs to
    // one organization and lives in that organization's own tenant database,
    // so publishing it takes nothing away from anybody else.
    //
    // Written as literals rather than imported from the use cases that declare
    // them, for this package's standing reason: it is `business:policy` and may
    // depend only on `layer:entifix`/`layer:utils`, so it cannot reach a domain
    // package. The source scan in `@r10c/slices` is what keeps these two strings
    // and the `@useCase()` declarations from drifting apart.
    `${CATALOG_DOMAIN}:product-offering:publish`,
    `${CATALOG_DOMAIN}:product-offering:unpublish`,
    // What one of an offering is (ADR 0082 §3), until it is first published.
    `${CATALOG_DOMAIN}:product-offering:set-sale-unit`,
    // A box or a roll drawing on its base offering's stock (ADR 0082 §7).
    `${CATALOG_DOMAIN}:product-offering:draw-on-stock`,
    // Several offerings sold together at one price (ADR 0086).
    `${CATALOG_DOMAIN}:product-offering:set-kit`,
    // What to suggest buying with an offering (ADR 0087).
    `${CATALOG_DOMAIN}:product-offering:set-suggestions`,
    // What an offering holds for each characteristic its version declares,
    // and what a version in design declares (ADR 0014).
    `${CATALOG_DOMAIN}:product-offering:set-characteristic-values`,
    `${CATALOG_DOMAIN}:product-specification:set-characteristics`,
    // Which colour, size, finish or capacity of its product it is (ADR 0085).
    `${CATALOG_DOMAIN}:product-offering:set-variant`,
    // Where a price steps down by quantity (ADR 0082 §8).
    `${CATALOG_DOMAIN}:product-offering-price:set-price-tiers`,
    // A specification's lifecycle (ADR 0079 §1): the vendor's own versions,
    // moved by the same person who authors them. `revise` creates the next
    // version and `obsolete` is refused while anything published pins it.
    `${CATALOG_DOMAIN}:product-specification:release`,
    `${CATALOG_DOMAIN}:product-specification:revise`,
    `${CATALOG_DOMAIN}:product-specification:retire`,
    `${CATALOG_DOMAIN}:product-specification:obsolete`,
    // Loading the vendor's own catalog from a sheet (ADR 0084): every row is
    // written through the same rules a form save meets, into the vendor's own
    // tenant database, so it widens nothing `write` and `publish` do not.
    `${CATALOG_DOMAIN}:catalog-import:import`,
    // The platform vocabulary an offering is classified in: **read only**.
    // marketplace-service serves these reads to anonymous storefront traffic,
    // so granting them here is not a privilege — it only lets the nav name the
    // same permission the destination needs. Authoring stays with `super-admin`:
    // ADR 0022 makes `catalog-reference` operator-owned, because a tenant role
    // that could write it would let one vendor rewrite the browse tree every
    // other vendor is classified into.
    `${CATALOG_REFERENCE_DOMAIN}:*:read`,
    // A vendor's own selling channels, authored in full — the mirror image of
    // the line above rather than a copy of it. `catalog-reference` is read-only
    // here because it is operator-owned platform vocabulary that every vendor
    // shares; a `SalesChannel` is tenant-plane and belongs to the one
    // organization whose handle the request resolved to, so writing it can
    // reach nobody else's data (ADR 0024).
    // ⚠️ Writes are **named per entity**, never `sales-management:*:write`: a
    // customer import is written by its verb alone and an account by its
    // ledger alone, and a wildcard would serve a Save their routes refuse
    // (ADR 0084's lesson, ADR 0088 §8). A customer is never deleted.
    `${SALES_DOMAIN}:*:read`,
    `${SALES_DOMAIN}:sales-channel:write`,
    `${SALES_DOMAIN}:sales-channel:delete`,
    `${SALES_DOMAIN}:customer:write`,
    // An owner selling at their own counter. Granted explicitly rather than
    // left to the wildcards above, which cover the three CRUD actions and not a
    // declared verb.
    `${SALES_DOMAIN}:sales-channel:sell`,
    // A customer's prices and how much they may owe are the owner's decisions;
    // a payment on account is anyone's at the till (ADR 0088).
    `${SALES_DOMAIN}:customer:set-prices`,
    `${SALES_DOMAIN}:customer:set-credit-limit`,
    `${SALES_DOMAIN}:customer:record-payment`,
    `${SALES_DOMAIN}:customer:send-statement`,
    `${SALES_DOMAIN}:customer:refund-credit`,
    // Forgiving interest gives the vendor's money away: the owner's, as the
    // limit is (ADR 0091 §4).
    `${SALES_DOMAIN}:customer:waive-interest`,
    // Inviting a customer to link their storefront account, and ending the
    // link: who may buy on the vendor's credit online is the vendor's call,
    // as the limit is (ADR 0093 §3).
    `${SALES_DOMAIN}:customer:invite-buyer`,
    `${SALES_DOMAIN}:customer:unlink-buyer`,
    // Loading the vendor's customers, their limits and what they already owed
    // from a sheet (ADR 0088 §8): each row through the rules a save and
    // `set-credit-limit` meet, so the owner's decision as both are.
    `${SALES_DOMAIN}:customer-import:import`,
    // Customers' own prices from a sheet (ADR 0088 §10): what `set-prices`
    // decides row by row, so the owner's as that verb is.
    `${SALES_DOMAIN}:customer-import:import-prices`,
    // A vendor's own stock. ⚠️ **Named per entity, deliberately not
    // `stock-management:*:write`.** A wildcard here would also grant
    // `stock-management:reservation:write`, which is the one permission in this
    // table that a session must never carry: the reservation route is
    // authorized by a service token because the organization comes from the
    // *item* and a buyer's session names none
    // ([ADR 0023](../../../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
    // Granting it to a role would not by itself open the route — the route
    // decides which credentials it accepts — but it would leave the weaker
    // credential one guard-swap away from being the security level, which is
    // exactly what that record forbids.
    //
    // There is also **no `stock-item:write`**, for a different reason: nothing
    // writes a `StockItem` directly. Its counters move by `$inc` over the
    // append-only ledger, so a route that saved one would be the
    // read-modify-write ADR 0010 prohibits, and a grant for it would suggest
    // such a route ought to exist.
    `${STOCK_DOMAIN}:stock-item:read`,
    `${STOCK_DOMAIN}:stock-movement:read`,
    `${STOCK_DOMAIN}:stock-movement:write`,
    // Reading the holds against one's own stock — support answering "why did
    // this buyer lose their basket?". Writing one is not a person's act.
    `${STOCK_DOMAIN}:reservation:read`,
    // Reading orders: a vendor answering "where is my customer's parcel?", an
    // operator reading a report.
    //
    // ⚠️ **No `product-order:write` for any role, and none is coming.** An order
    // is written by the checkout flow, which holds stock in a vendor's tenant
    // store before it writes anything — that is a crossing authorized by a
    // service token, not an act a session can perform. A grant here would be
    // inert against the route that exists and would suggest a save route ought
    // to, which is how a receipt becomes editable
    // ([ADR 0023](../../../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
    `${ORDER_DOMAIN}:product-order:read`,
    // Checkout groups, read across buyers by an operator; a vendor holding this
    // grant reads nothing, because a group would show them the other sellers in
    // a basket and the narrowing gives a vendor none (ADR 0069).
    `${ORDER_DOMAIN}:checkout-group:read`,
    // What a vendor may do to their own order, as a **verb** — the same move
    // `sales-channel:sell` above makes, and for the same reason. There is no
    // `write`: cancelling is a named act with its own rules, not a save that
    // happens to change a status. Delivering the goods is the shipment's, under
    // `shipping-order-management` below, since the order stopped spanning
    // vendors (ADR 0069, ADR 0070).
    //
    // ⚠️ **`cancel` is granted although a cancellation refunds money**, and that
    // is not an oversight. The refund itself is dispatched behind a crossing
    // token by a flow; what this grants is the authority to *ask*, which a
    // vendor must have — they are the party who knows the parcel cannot be sent.
    // The narrowing shows a vendor only their own orders, so it is only theirs
    // they can ask about
    // ([ADR 0058](../../../../../docs/adr/0058-the-order-after-payment.md)).
    //
    // Written as a literal rather than imported from the use case that declares
    // it, for this package's standing reason: it is `business:policy` and may
    // depend only on `layer:entifix`/`layer:utils`, so it cannot reach a domain
    // package. The source scan in `@r10c/slices` keeps the two from drifting.
    `${ORDER_DOMAIN}:product-order:cancel`,
    // Taking goods back on a fulfilled order (ADR 0089), a verb for the reason
    // `cancel` is one: its money goes back by a flow behind a crossing token,
    // and what this grants is the authority to ask. The returns it made are
    // read narrowed to the vendor's own.
    `${ORDER_DOMAIN}:product-order:return`,
    `${ORDER_DOMAIN}:product-return:read`,
    // A buyer's return request, decided by the vendor (ADR 0090 §3).
    `${ORDER_DOMAIN}:return-request:read`,
    `${ORDER_DOMAIN}:return-request:accept`,
    `${ORDER_DOMAIN}:return-request:decline`,
    // A payment-link order's two verbs (ADR 0081): setting the link the buyer
    // pays by, and confirming the payment with its authorization number. Each
    // is one conditional write on `awaiting-payment`, on the vendor's own
    // orders only, and neither is a `write`. Literals for the reason above.
    `${ORDER_DOMAIN}:product-order:set-payment-link`,
    `${ORDER_DOMAIN}:product-order:confirm-payment`,
    `${ORDER_DOMAIN}:product-order:attach-payment-evidence`,
    // A measured line adjusted before payment, for the buyer to accept
    // (ADR 0092 §2): staff work at the counter, on the vendor's own orders.
    `${ORDER_DOMAIN}:product-order:adjust-lines`,
    // The organization's own fiscal identity — the NIT, legal name, regime and
    // establishment every order it sells is documented under (ADR 0078 §6).
    // A verb rather than `organization:write`, because the record's name, slug
    // and status are the operator's; and only the caller's active
    // organization, which the use case enforces. A literal for the standing
    // reason above; the `@r10c/slices` source scan keeps it honest.
    'party-management:organization:set-fiscal-identity',
    // Whether the organization takes payment by a link it sends the buyer
    // (ADR 0081 §1) — a promise only the seller keeps, so its own `admin`
    // makes it, for its active organization alone. A literal, as above.
    'party-management:organization:set-payment-link-acceptance',
    // The WhatsApp number its buyers may write to (#671): public, and the
    // organization's own to state. A literal, as above.
    'party-management:organization:set-whatsapp-number',
    // Which modules the organization is provisioned for, read live rather
    // than from the token, for its Módulos screen (ADR 0096). Its own active
    // organization only, which auth-service enforces. A literal, as above.
    'access-management:entitlement:read',
    // The shop's own roles and who holds them (ADR 0098): writing a role,
    // deleting one nobody holds, reading the staff and assigning their roles,
    // and inviting a member of staff. Its own active organization only, which
    // auth-service enforces, and never more than the admin holds — the role's
    // ceiling is checked against the saving caller. None of these is
    // grantable to a role, so a staff member can never hand out roles.
    // Literals, as above.
    'access-management:role:read',
    'access-management:role:write',
    'access-management:role:delete',
    'access-management:role:set-permissions',
    'access-management:membership:read',
    'access-management:membership:assign-roles',
    'party-management:organization:invite-staff',
    // A vendor's shipments: reading them, handing a parcel to a courier, and
    // recording what the courier reported — and, before the dispatch, the guide
    // the parcel leaves with (ADR 0081 §11). Verbs rather than a `write`,
    // because each is a different act with a different consequence — a
    // dispatch is the delivery flow's pivot, a delivery may record cash taken,
    // a refusal and a return put stock back
    // ([ADR 0070](../../../../../docs/adr/0070-fulfilment-and-cash-on-delivery.md)).
    // Opening, holding and withdrawing a shipment are a flow's, behind a
    // crossing token, and granted to no role.
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:read`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-guide`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:dispatch`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-delivery`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-refusal`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-return`,
    // A return a courier collects (ADR 0090 §4): collected from the buyer,
    // then received — the move a pickup return's refund waits for.
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-pickup`,
    `${SHIPPING_ORDER_DOMAIN}:shipping-order:record-receipt`,
    // Reading payments — reconciliation, and answering "did this actually go
    // through?". Granted here and **not** to `user`: the read is unscoped, so
    // this is a platform-wide view of every payment taken, which is an
    // administrative capability rather than a buyer's own history. The scope
    // that would let it drop a tier is ADR 0054's recorded residual.
    //
    // ⚠️ **No `payment:write` for any role, and none is coming.** A capture is
    // the checkout flow's pivot, dispatched behind a crossing token; a grant
    // here would be inert against the route that exists and would suggest a
    // save route ought to, which is how a ledger becomes editable.
    `${PAYMENT_DOMAIN}:payment:read`,
    // Reading refunds, on the same terms and for the same reason as the capture
    // above: a refund is the record that a charge was given back, and evidence
    // nobody can read is evidence that might as well not have been kept
    // ([ADR 0058](../../../../../docs/adr/0058-the-order-after-payment.md)).
    //
    // ⚠️ **Named beside `payment:read` rather than widened to
    // `payment-management:*:read`.** The wildcard would sweep in whatever this
    // domain gains next, and what it gains next is the record of money moving.
    //
    // ⚠️ **No `refund:write` for any role.** Refunding is dispatched behind a
    // crossing token by the cancellation flow, exactly as a capture is; a grant
    // here would be inert against the route that exists and would suggest a save
    // route ought to.
    `${PAYMENT_DOMAIN}:refund:read`,
    // Each vendor order's share of a payment — what was taken for it and what
    // has gone back. Reconciliation's view, on the terms of the two reads
    // above: unscoped, so administrative (ADR 0069).
    `${PAYMENT_DOMAIN}:payment-allocation:read`,
    // What the platform charges this vendor, what it has taken, and what it
    // owes. Granted where `payment:read` could not be, and the difference is
    // the scope: every settlement record carries a `vendorId`, so the routes
    // narrow the result to the caller's own organization and an operator's
    // session is the only one that reads across vendors
    // ([ADR 0057](../../../../../docs/adr/0057-settlement-joins-the-sale-to-its-payment.md)).
    //
    // ⚠️ **Named per entity rather than `settlement-management:*:read`.** The
    // wildcard would sweep in whatever this domain gains next, and this is the
    // domain whose records are a vendor's negotiated terms — the one place a
    // future entity should have to be granted deliberately.
    `${SETTLEMENT_DOMAIN}:agreement:read`,
    `${SETTLEMENT_DOMAIN}:commission-entry:read`,
    `${SETTLEMENT_DOMAIN}:settlement-run:read`,
    `${SETTLEMENT_DOMAIN}:vendor-payout:read`,
    // ⚠️ **No `agreement:write` for this role, and that is the point of the
    // omission.** Setting what the platform charges a vendor is one half of a
    // negotiation, and the vendor's own administrator is the other half of it —
    // an `admin` who could write this row could set their own commission to
    // zero. It is an operator act, reached through `super-admin`'s wildcard.
    //
    // ⚠️ **No `settlement-run:write` either.** Opening a run moves money for
    // every vendor on the platform at once, which is not a tenant-scoped act in
    // any sense; and no role holds a write on the ledger or the payouts, which
    // a fold produces and nobody authors.
    `${AUTHN_DOMAIN}:user-identity:read`,
    `${AUTHN_DOMAIN}:user-identity:write`,
    // Two use-case verbs, not CRUD. Changing somebody's role or status and
    // ending every session they hold are acts a generic `write` was standing in
    // for; naming them is what lets a surface offer them and a route guard say
    // what it is guarding (ADR 0026).
    //
    // Written as literals rather than imported from the use cases that declare
    // them: this package is `business:policy`, which may depend only on
    // `layer:entifix`/`layer:utils`, so it cannot reach a domain package. The
    // source scan in `@r10c/slices` is what keeps these two strings and the
    // `@useCase()` declarations from drifting apart.
    `${AUTHN_DOMAIN}:user-identity:update-aspects`,
    `${AUTHN_DOMAIN}:user-identity:revoke-sessions`,
    // The self-service half, held by every role — see the note on `user`.
    `${AUTHN_DOMAIN}:user-identity:sign-out-others`,
    // Ending one of your own sessions, the row on the sessions screen. Held by
    // every role beside `sign-out-others`, for the same reason.
    `${AUTHN_DOMAIN}:user-device:sign-out-session`,
    // Moving your session to another organization you are a member of. Held
    // by every role: the membership is what decides, and a role with none has
    // nothing to switch to.
    `${AUTHN_DOMAIN}:user-identity:switch-organization`,
    // Reading identifiers is how the user list shows who an account is; it is
    // granted explicitly rather than as `authn:*:read` so a future sensitive
    // entity in this domain is not swept in by accident.
    `${AUTHN_DOMAIN}:entity-identifier:read`,
    // Seeing where a user is signed in — incident response. Note this is
    // another person's device and IP history, so it is granted deliberately and
    // not folded into `user-identity:read`.
    //
    // Read only. Ending those sessions used to ride on `user-device:write`,
    // which named the record they are listed against rather than the act; it is
    // now `user-identity:revoke-sessions` above, and nothing writes a
    // `UserDevice` through a guarded route, so the write grant is gone rather
    // than left behind to look like it still authorizes something.
    `${AUTHN_DOMAIN}:user-device:read`,
    // Who from the platform went into this shop, why and for how long — the
    // shop's own access log (ADR 0012). authn-service narrows the read to the
    // session's active organization, so an admin sees their own shop's
    // crossings and nobody else's.
    `${AUTHN_DOMAIN}:crossing:read`,
  ],
  // The developer tier: everything, including future tooling not yet modelled.
  'super-admin': [
    '*:*:*',
    // Declared explicitly although the line above already covers it.
    //
    // `*:*:*` is the catch-all for capabilities that do not exist yet; it is
    // not a substitute for naming a verb that does. `@r10c/slices` asserts that
    // every declared verb appears in some grant, and a wildcard satisfying that
    // check would make it vacuous for exactly the verbs most worth checking —
    // the ones only the operator holds.
    //
    // Retiring the shared brand and category vocabulary is `super-admin`'s
    // alone, and deliberately not `admin`'s: ADR 0022 makes `catalog-reference`
    // operator-owned, because a tenant role that could retire a brand would let
    // one vendor take a classification away from every other vendor using it.
    // The entityKey segment is wildcarded (both entities, one lifecycle); the
    // **action** segment is not, which is what keeps ADR 0026's residual intact
    // — no role but `super-admin` wildcards an action, so a new verb still
    // escalates to nobody.
    `${CATALOG_REFERENCE_DOMAIN}:*:retire`,
    // Restoring is retiring's other direction, and the operator's alone for the
    // same reason: putting a brand back puts it back for every vendor.
    `${CATALOG_REFERENCE_DOMAIN}:*:restore`,
    // A vendor's commission terms and the run that settles their ledger are
    // the operator's alone (ADR 0057): an `admin` who could write the terms
    // could set their own commission to zero.
    `${SETTLEMENT_DOMAIN}:agreement:write`,
    `${SETTLEMENT_DOMAIN}:settlement-run:write`,
    // Recording the transfer that paid a vendor (ADR 0058 §9): the operator
    // moves the platform's money, and a vendor recording their own payout as
    // paid would be a receipt written by the payee.
    `${SETTLEMENT_DOMAIN}:vendor-payout:disburse`,
    // Taking a published offering off the storefront, and letting it back
    // (ADR 0099): the platform's moderation, never a shop's — a shop that
    // could hold an offering could hold a competitor's.
    'marketplace-catalog:offering-hold:write',
    'marketplace-catalog:offering-hold:release',
    // The operator's own sessions, for the same reason: this is not a capability
    // `*:*:*` should be the only thing granting, because the day somebody
    // narrows that wildcard nobody should discover it by being unable to sign
    // themselves out.
    `${AUTHN_DOMAIN}:user-identity:sign-out-others`,
    // Ending one of your own sessions, the row on the sessions screen. Held by
    // every role beside `sign-out-others`, for the same reason.
    `${AUTHN_DOMAIN}:user-device:sign-out-session`,
    // Moving your session to another organization you are a member of. Held
    // by every role: the membership is what decides, and a role with none has
    // nothing to switch to.
    `${AUTHN_DOMAIN}:user-identity:switch-organization`,
    // Cancelling any vendor's order. Named here as well as under `admin`
    // because an operator's reach is genuinely wider rather than the same act
    // with a different badge: a vendor cancels their own orders, an operator
    // anybody's. That widening lives in order-service's scope predicate, and
    // naming the verb here is what keeps it reachable if the wildcard above is
    // ever narrowed.
    `${ORDER_DOMAIN}:product-order:cancel`,
    // A shop's lifecycle (ADR 0097): opening one, the modules it has,
    // suspending and reinstating it, and inviting its admins — the operator's
    // alone, because each decides what a whole organization may do. Reading
    // every organization belongs here too: a shop's `admin` reads its own
    // settings through the verbs' own reads, never the list.
    'party-management:organization:read',
    'party-management:organization:onboard',
    'party-management:organization:set-entitlements',
    'party-management:organization:suspend',
    'party-management:organization:reinstate',
    'party-management:organization:invite-admin',
    // Going into one shop to help, and coming back (ADR 0012): a **read**
    // crossing, which the fleet policy refuses every write but leaving, and
    // the record of every crossing ever opened. ⚠️ `crossing:act` — the
    // crossing that may write — is deliberately named on no role: only the
    // wildcard above reaches it, so narrowing that wildcard takes it away
    // first, and no rung below can ever be given it by an edit to one line.
    `${AUTHN_DOMAIN}:crossing:open`,
    `${AUTHN_DOMAIN}:crossing:end`,
    `${AUTHN_DOMAIN}:crossing:read`,
  ],
};
