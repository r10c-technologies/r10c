# 89. A return is its own record, and a deposit is credit held

- Status: Accepted
- Date: 2026-12-01
- Revised: 2026-12-02 by [ADR 0090](0090-a-buyer-asks-for-a-return-the-vendor-decides-and-a-courier-may-bring-it-back.md) — a buyer asks for a return from the storefront and a courier may collect it: §8 no longer lists them.
- Area: business
- Read when: goods come back after a sale, or an account holds more than is owed — a return never edits the sale

## Context

Two records left the same gap open:

- ADR 0070 closes a delivery at `fulfilled` and says "a return after delivery
  is a flow of its own, not built". Today nothing leaves `fulfilled`: the only
  return is a parcel refused before it was delivered.
- ADR 0088 §7 left returns and deposits out of the customer account
  (Discussion #613). A counter sale closes `fulfilled` in its own flow and a
  cancellation is legal only before that, so goods a customer brings back to
  the till had no way to reach their account.

The two are one feature. A return credited to an account that owes less than
the credit leaves money held for the customer, which is a deposit. Building
returns with a cap at zero would be a cap to tear out later.

What already stood and is reused:

- a partial refund by order, bounded by a guarded `$inc` on the allocation
  (ADR 0058, ADR 0069);
- `stock.restore` with `cause: 'return'` (ADR 0070);
- the fiscal sweep that certifies and annuls (ADR 0078 §6).

What did not hold for a return:

- settlement reversed an order once, and only when it was cancelled, and
  wrote the refunded amount with `$set`, so a second partial refund
  overwrote the first;
- the fiscal sweep can only annul a whole document;
- a payment on account could not exceed the balance, and aging dropped any
  credit left over.

## Decision

### 1. A return is its own record, and a sale stands

A `ProductReturn` is written in the `order` store beside the order it came
from: which lines came back, how much of each, the share of money and tax
each is worth, why, who took it back and when. The order keeps only how much
of each line came back (`returnedQuantity`), what the settled returns gave
back (`returnedAmount`), and its status: `partially-returned`, then
`returned` when every line came back whole.

The sale's document, capture and commission stand. A return is a second fact
with its own money movement, as a refund is beside a capture (ADR 0058).

A return is legal from `fulfilled` and `partially-returned` only, within
`order.returnWindowDays` (30, a configuration row) of the order being handed
over — delivered, or closed at the counter. A cancellation is the way back for
an order still on its way.

The vendor records a return with the order's `return` verb, granted to `user`
and `admin`: the cashier takes goods back at the counter as they sold them.
The verb answers `202` with the flow to follow (ADR 0073).

### 2. A line's share telescopes, and a claim names what it was priced against

A returned line is worth `⌊total × (prior + q) ÷ sold⌋ − ⌊total × prior ÷ sold⌋`
of the line's total, and the same of its taxable base, its tax, a
presentation's base stock and each kit component. `prior` is what earlier
returns hold of the line. The shares of every return on one line sum to the
line exactly: the last unit takes whatever centavo the earlier floors left.

That holds only if no two returns are priced against the same `prior`. So the
return carries the `prior` each line was priced against, and the claim matches
only while the line still holds it. A return priced against a line another
return moved since is refused `returnStale`; reading the order again and
returning what is left is the remedy. A burst of returns on one line never
returns more than was sold, and never refunds a centavo the sale did not take.

The order store rewrites a return's lines under the order's `returnRevision`
inside one unit, so a claim, a release and a settle racing on one order never
write from the same read. A release or a settle that lost the race reads again
and lands; a claim that lost it is stale.

### 3. Money goes back the way it came

The return flow's pivot is `payment.refund@3` with `cause: 'return'`, for the
return's amount, whatever the tender:

| Tender                                     | What the refund does                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| card, counter cash                         | the provider refunds the share                                              |
| cash on delivery, payment link, on account | recorded only: the vendor collected that money, so giving it back is theirs |

Recording a refund the provider never sees keeps the payment ledger and
`payment.refunded` the single truth of money moved, and the allocation's
guarded `$inc` bounds it all the same. A cancellation's refund of a
payment-link order is recorded the same way since this decision.

### 4. Settlement reverses the return's own share

`order.returned` carries the order as a whole fact (ADR 0078 §2) and the
return: its id, amount, base, tax and lines. Settlement subscribes to it and
writes a reversal per return and vendor, mirrored from its own ledger, never
re-priced (ADR 0058 §9), and telescoped onto the returns before it so a sale
returned in parts reverses to exactly the sale. Each reversal row names its
`returnId`, and the ledger's unique index includes it.

`payment.refunded` now says its `refundCause`. Settlement folds a
`cancellation` refund into the cancellation's join as before, and ignores a
`return` refund: the return's share arrives on `order.returned`, and folding
its refund would overwrite the cancellation's half of the join.

### 5. A sale on account is credited back on the account

After the pivot, `sales.credit-account@1` posts a `return-credit` movement for
the return's amount to the customer the sale was charged to. It is never
refused for a limit and never undone: the return's refund already stands.
One credit per return, keyed on the return and claimed on the command, behind
the crossing permission `sales-management:customer-account:credit`.

### 6. A balance below zero is credit held

A payment on account may exceed what is owed; a return may credit more than
the debt. Either leaves the balance below zero: credit the vendor holds for
the customer, a deposit. The record page, the printed and the mailed
statement say "saldo a favor" instead of a balance.

- The next sale on account draws it first. A charge is bounded by
  `balance + amount <= creditLimit`, so credit held raises what may be bought
  and the limit still bounds what is owed.
- The cashier pays it back in cash with the customer's `refund-credit` verb, a
  conditional write that matches only while `balance + amount <= 0`, so two
  tills cannot give the same credit back. Kind `credit-refund`.
- Aging settles charges with payments and return credits, oldest first; credit
  paid back leaves the pool; what is left is the negative balance, not an age.

### 7. A settled return is issued a credit note

The fiscal sweep issues a `NCRE` credit note for every settled return of a
certified sale, through `FiscalCertifier.creditNote`, keyed on the return. A
return whose sale is not certified yet waits for a later pass. A refusal is
recorded on the return and retried after `order.fiscalRetryBackoffMs`; it never
moves the return or the order. A fulfilled sale is never annulled for a
return.

### 8. Not in this decision

- A return of an order not handed over: that is a cancellation.
- Returning shipping, fees or anything not on an order line.

## Consequences

- An order line carries `returnedQuantity` and `returningQuantity`, and an
  order `returnedAmount` and `returnRevision`. Every write that moves a line
  for a return is conditional on the revision it read.
- The order slice exposes the `return` verb, three crossing routes on
  `product-order:write` — `POST /api/product-return`, `DELETE
/api/product-return/:id`, `POST /api/product-return/:id/settlement` — and a
  vendor's narrowed read of returns. It publishes `order.returned`, which
  settlement folds and the realtime slice pushes.
- The coordinator serves `POST /api/flow/return` on
  `order-management:product-order:write`, as a cancellation.
- `payment.refund` is version 3 and `payment.refund-after-delivery` version 2:
  both say why the money goes back.
- `sales-management:customer-account:credit` joins the crossing permissions,
  unpaired for the reason a refund is: un-crediting is charging the customer
  again.
- `PaymentExceedsBalance` is gone; `CreditRefundExceedsCredit` refuses credit
  paid back past what is held.
- A contact's redaction waits for every order to be closed, and an order
  partly or wholly returned counts as closed.

## Trigger

Revisit when a buyer must be able to ask for a return themselves, when a
courier collects returns, or when a return must reach an accounting module.
