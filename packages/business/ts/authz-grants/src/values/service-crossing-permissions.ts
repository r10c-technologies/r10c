import {
  makeStaticServiceCrossingPolicy,
  type Permission,
} from '@entifix/authz';

import {
  ORDER_DOMAIN,
  PAYMENT_DOMAIN,
  SALES_DOMAIN,
  SHIPPING_ORDER_DOMAIN,
  STOCK_DOMAIN,
} from './role-permissions';

/**
 * What a **service** may do when it crosses into another party's tenant storage
 * — the whole of it, in one list.
 *
 * A platform-plane caller sometimes acts for an organization it was *handed*
 * rather than one it picked: checkout reserving a vendor's stock, where the
 * organization comes from the item and a buyer's session names none. That call
 * presents a service token and an explicit organization, and this table is what
 * decides whether the token may do the thing it is asking to do
 * ([ADR 0023](../../../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
 *
 * ⚠️ **Deliberately not part of `ROLE_PERMISSIONS`, and never read by `can()`.**
 * `permissionsOf` expands grants by looking a *role string* up in that table, so
 * a crossing grant living there would be inherited by any access token carrying
 * the matching string — turning a session claim into a cross-organization write.
 * Two tables, two lookups, and the only way to reach this one is
 * {@link r10cServiceCrossingPolicy}, which no session guard calls.
 *
 * ⚠️ **No wildcards.** A `*` segment here would make fleet membership itself the
 * capability, which is the distinction the token/permission split exists to
 * draw: the token proves the caller is the fleet, this list says what the fleet
 * may do. Adding a crossing is therefore an explicit line, reviewed as one.
 */
export const SERVICE_CROSSING_PERMISSIONS: readonly Permission[] = [
  // A hold's whole life, and each end of it is its own line. None is a person's
  // act — no role grants them, and the routes that serve them accept no session
  // (ADR 0023).
  //
  // ⚠️ **Three permissions rather than one `reservation:*`.** The wildcard would
  // be shorter and would say something false: a caller that may *release* a hold
  // is giving a claim back and can at worst free stock early, while a caller
  // that may *convert* one consumes the goods and moves `onHand`. Collapsing
  // them makes the weaker act carry the stronger one's authority, which is the
  // same mistake as accepting two credentials on one route.
  `${STOCK_DOMAIN}:reservation:write`,
  `${STOCK_DOMAIN}:reservation:release`,
  `${STOCK_DOMAIN}:reservation:convert`,
  // A seller's measured adjustment resizing one hold, and its compensation
  // giving the old size back (ADR 0092 §4) — a pair under one permission, as
  // a shipment's hold and release are. Not `write`: a resize moves a live
  // hold, and must not carry the authority to take a new one.
  `${STOCK_DOMAIN}:reservation:resize`,
  // Putting the goods back when a paid order is cancelled.
  //
  // ⚠️ **Not a fourth reservation verb, and not the reversal of `convert`.** By
  // the time an order is `paid` the hold is `converted`, its sale movement is
  // written and the ledger is append-only — so there is no hold left to act on
  // and nothing to un-convert. This is a *new* `+quantity` movement with
  // `reason: 'cancellation'`, which is why it names the ledger entity rather
  // than the hold
  // ([ADR 0058](../../../../../docs/adr/0058-the-order-after-payment.md)).
  //
  // ⚠️ **`restore` rather than `stock-movement:write`.** The session-guarded
  // `POST /api/stock-movement` is granted to `admin` under that permission, and
  // naming it here would let a crossing token reach a vendor's whole ledger —
  // any reason, any sign — instead of the one correction a cancellation makes.
  `${STOCK_DOMAIN}:stock-movement:restore`,
  // Writing the order the holds above were taken for, and deleting it when a
  // later step fails. Also not a person's act: the buyer behind a checkout holds
  // no grant over the receipt the coordinator writes on their behalf, and
  // `ROLE_PERMISSIONS` grants `product-order:read` and nothing more
  // ([ADR 0023](../../../../../docs/adr/0023-service-to-service-tenant-crossing.md)).
  //
  // ⚠️ `delete` here is a **compensation**, not a customer-facing cancel. A
  // cancellation is a business event with its own record and its own money
  // consequences; this undoes a step that should not have happened.
  `${ORDER_DOMAIN}:product-order:write`,
  `${ORDER_DOMAIN}:product-order:delete`,
  // Opening the buyer's checkout group before any vendor's order, and deleting
  // it as that step's compensation. The group is the buyer's receipt across
  // sellers, written on their behalf exactly as an order is (ADR 0069).
  `${ORDER_DOMAIN}:checkout-group:write`,
  `${ORDER_DOMAIN}:checkout-group:delete`,
  // Mailing the buyer their receipt and a one-time access link, the
  // checkout's last step (ADR 0076 §6). Its own permission rather than
  // `write`: the coordinator that opens a group need not be the caller that
  // makes mail go out, and each crossing route is one reviewed line.
  `${ORDER_DOMAIN}:checkout-group:send-receipt`,
  // "Find my order": a fresh access link mailed to the email on file
  // (ADR 0076 §6). The one crossing a **browser-facing host** makes, so its
  // route names its caller and opens only to the storefront's own token —
  // never the coordinator's, which opens every other line here.
  `${ORDER_DOMAIN}:checkout-group:send-access-link`,
  // Taking the money the order above was placed for — the checkout flow's
  // **pivot**, and the one crossing on this list that cannot be undone.
  //
  // ⚠️ **There is deliberately no `payment:delete` beside it.** Every other
  // write here is paired with its reversal because every other step is
  // compensatable; a capture is not. A refund is a new record with its own money
  // movement, not the absence of this one — ADR 0039's "a refund is not an
  // uncharge" — so a delete permission would authorize erasing the evidence that
  // a customer was charged
  // ([ADR 0054](../../../../../docs/adr/0054-capture-is-the-pivot-and-the-bus-carries-what-follows.md)).
  `${PAYMENT_DOMAIN}:payment:write`,
  // Sending the money back, which the cancellation flow's pivot dispatches.
  //
  // ⚠️ **This is not the reversal the note above says `payment:write` has
  // none of, and it must not be read as one.** A reversal would undo the
  // capture; this writes a second record of a second money movement, leaving
  // the evidence of the first exactly where it was. Its own reversal question
  // has the same answer as the capture's: there is none, because un-refunding
  // is charging a customer again
  // ([ADR 0058](../../../../../docs/adr/0058-the-order-after-payment.md)).
  `${PAYMENT_DOMAIN}:refund:write`,
  // Recording the cash a courier collected for a cash-on-delivery order, which
  // the delivery flow dispatches after the delivery. A new money movement — a
  // `cod` payment for one order — with no reversal beside it, for the reason a
  // capture has none (ADR 0070).
  `${PAYMENT_DOMAIN}:collection:write`,
  // Asking whether a seller's order may be paid cash on delivery: a read the
  // checkout makes before its commit point, behind a crossing because the buyer
  // asking holds no grant over a vendor's terms. Read-only, so nothing to pair.
  `${PAYMENT_DOMAIN}:cod-eligibility:read`,
  // A shipment's flow-driven life, each move its own line: opening it once the
  // checkout commits, holding it while a cancellation runs (and releasing the
  // hold, under the same permission, since a release only gives the lock
  // back), withdrawing it for good, and the delivery flow's dispatch step
  // ([ADR 0070](../../../../../docs/adr/0070-fulfilment-and-cash-on-delivery.md)).
  //
  // ⚠️ **`dispatch-step` is not the vendor's `dispatch`.** The vendor's verb is
  // a session act on their own shipment; this is the coordinator dispatching
  // the pivot of a flow it runs. One name for both would let a crossing token
  // carry a vendor's authority, or the reverse.
  `${SHIPPING_ORDER_DOMAIN}:shipping-order:open`,
  `${SHIPPING_ORDER_DOMAIN}:shipping-order:hold`,
  `${SHIPPING_ORDER_DOMAIN}:shipping-order:withdraw`,
  `${SHIPPING_ORDER_DOMAIN}:shipping-order:dispatch-step`,
  // A pickup return's pivot (ADR 0090 §4–§5): a courier sent to collect the
  // goods. Unpaired: once a courier is on the way the return goes ahead, and a
  // pickup never received is withdrawn under `withdraw` above.
  `${SHIPPING_ORDER_DOMAIN}:shipping-order:open-pickup`,
  // A sale on account and its undoing (ADR 0088 §4): the checkout charges the
  // customer's account before its commit point, and reverses the charge when
  // it compensates — a pair, as a hold and its release are.
  `${SALES_DOMAIN}:customer-account:charge`,
  `${SALES_DOMAIN}:customer-account:reverse-charge`,
  // A return's share credited to the account of the sale on account it came
  // from (ADR 0089 §5) — after the return's refund, so never undone; unpaired
  // for the reason a refund is: un-crediting is charging the customer again.
  `${SALES_DOMAIN}:customer-account:credit`,
  // A storefront buyer's terms at one vendor (ADR 0093 §4): the coordinator
  // reads the customer the verified buyer is linked to, their prices and
  // what they may still owe, before it composes a sale on account. A read,
  // so unpaired.
  `${SALES_DOMAIN}:customer-account:terms`,
];

/**
 * May a caller holding a valid service token exercise this permission?
 *
 * Separate from {@link can} on purpose — see the note above. This is r10c's
 * binding of the framework's `ServiceCrossingPolicy` port, so the comparison
 * still goes through `permissionMatches` rather than `includes` and a required
 * permission is matched by the same rule everywhere in the system; what differs
 * is only which list is consulted.
 */
export const r10cServiceCrossingPolicy = makeStaticServiceCrossingPolicy(
  SERVICE_CROSSING_PERMISSIONS,
);
