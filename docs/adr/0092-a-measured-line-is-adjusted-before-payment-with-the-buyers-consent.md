# 92. A measured line is adjusted before payment, with the buyer's consent

- Status: Accepted
- Date: 2026-12-02
- Area: business
- Read when: a seller cuts other than was ordered — before payment only, with the buyer's consent, and payment reads the order

## Context

[ADR 0082](0082-an-offering-is-sold-in-a-unit-with-a-step.md) §9 fixed a sale
at placement: "a sale never grows after it is placed". The amount is what the
capture, the payment link, the tax and the DTE all take, and charging more
than was informed is what art. 71 a penalises. It rejected adjusting after
measuring for its cost: a second capture or link, a re-stated tax, a consent
step and a wait. Discussion #617 asks for it: a seller of fabric, cable or
leather cuts 2.62 m against an order for 2.50 m, and today must either give
the excess away or cancel.

One order already waits between placement and payment, with nothing taken:
an order paid by a link the seller sends and confirms
([ADR 0081](0081-an-order-waits-for-a-payment-the-seller-confirms-and-a-receipt-is-a-file.md)).
No capture, no DTE and no settlement exists for it until the seller confirms.
That is the one place an adjustment costs a consent step and nothing else.

## Decision

### 1. Only an order awaiting payment

A seller may adjust lines of an order in `awaiting-payment`, and nothing else.
A card capture has happened at the commit point and cash on delivery is
collected for an amount the courier already holds; both keep §9 as written.

### 2. The quantity moves, the price stands

`adjust-lines` is a verb on `order-management:product-order:adjust-lines`,
granted to `user` and `admin`. It names new quantities for one or more lines,
each:

- on a line that holds its own stock — a presentation draws on a base and a
  kit on its components, and neither is measured at the counter
  (`lineNotAdjustable`);
- a whole number in the line's scale, at least one unit of it, and within
  `order.adjustMaxPercent` (15, seeded) of the quantity the line stands at,
  up or down (`adjustmentOutOfRange`). The line's step and minimum do not
  apply: a measured cut is what was measured;
- costing at least one minor unit (`lineBelowOneMinorUnit`).

The line keeps its placed unit price and `tierFrom`. A smaller cut that falls
below a tier's threshold is not re-priced: the buyer was quoted that price.
`lineTotal` is computed once, by the one function, on the placed terms. The
order's new total is the sum of its lines whatever the regime, so the buyer
sees what they would pay before any tax is apportioned.

One adjustment applies per order: a seller replaces a proposal nobody
answered, or one rejected or failed, and never one running or applied
(`adjustmentClosed`).

### 3. The buyer consents

The adjustment is proposed on the order, which stays `awaiting-payment`, and
the buyer is mailed the lines as ordered and as measured and the new total.
While one is proposed or running, `confirm-payment` is refused
(`adjustmentPending`). The buyer accepts or rejects from the receipt with the
receipt capability, no session. A rejection leaves the order as placed; the
seller confirms it as it was or cancels it (ADR 0058).

### 4. Accepting is a flow

The adjustment crosses two stores, so accepting starts an `adjustment` flow
on the coordinator, keyed on the adjustment — a second click follows the same
flow. order-service states the order, the adjustment, the lines revision and
every line of the document; the coordinator re-taxes the whole document under
the seller's regime with the checkout's own `taxDocument` (ADR 0078 §6), since
one line's tax share moves with every other's, and refuses a regime it holds
no rule for.

1. `order.claim-adjustment` — `proposed → accepted`, so nothing replaces it and
   the payment waits. Compensated by `accepted → failed`.
2. `stock.resize`, per measured line — the hold takes the new quantity, one
   conditional change to the counters; growth is refused if the stock cannot
   cover it (`insufficientStock`), and a hold that ended — or a line whose
   vendor holds no stock, which took none — is refused too
   (`reservationNotHeld`). The hold is found by the reference the checkout
   named it by when it took it, its group and the line
   (`stock.reserve@5`), since the order never learns the id stock-service
   mints. The hold remembers what it took before, and the compensation gives
   it back.
3. `order.apply-adjustment`, the commit point — the lines, the order's net,
   tax and total, and the group's total for its currency are rewritten in one
   unit, conditional on the order still waiting and on its `linesRevision`, and
   `order.adjusted` is announced to the vendor and the buyer's receipt.

A refusal before the commit point leaves the order as placed and the
adjustment `failed`; the buyer may be offered another.

### 5. What follows payment reads the order

The checkout's `paid` stage recorded the payment and opened the shipment from
the lines the flow **started** with. After an adjustment those are wrong. The
seller's confirmation now answers the wait (`order.payment-decision@3`) with
the order as confirmed — its total, net and tax, and the lines its parcel
carries, read off `order.payment-confirmed`, whose lines now carry what they
took from a base or a kit — and the `paid` stage binds them:
`payment.record-confirmation@2` and `fulfilment.open-confirmed@1` pin no
amount and no line. The start is never consulted for an amount after the
wait. Settlement prices a payment-link order's commission from the same
event, `order.payment-confirmed`, rather than from its placement: the
capture that follows carries the adjusted total, and the cut must be taken
on the lines that total was paid for.

### 5a. What the buyer consents to

The buyer answers the adjustment they were shown, by its id: one the seller
replaced since is refused `noAdjustmentProposed`, never accepted unseen.

### 6. The link

The payment link is a URL the seller pasted (ADR 0081 §2). The receipt shows
the adjusted total; a seller whose link carried an amount sends a new one.

## Consequences

- `ProductOrder` gains `adjustment*` members and `linesRevision`;
  `confirm-payment` refuses while an adjustment is proposed or running.
- order-service serves the verb, the buyer's acceptance and rejection, and the
  flow's claim, failure and application; the coordinator serves
  `POST /api/flow/adjustment`.
- `StockLedger.resize`/`unresize` and `POST|DELETE
/api/reservation/held/:reference/resize` on
  `stock-management:reservation:resize`, one permission for the pair; a hold
  carries the `reference` its checkout named it by.
- The checkout recipe's `paid` stage takes amounts and lines from the order,
  and settlement folds a link order's sale half from
  `order.payment-confirmed`.
- Order events rank `order.adjusted` between placing and confirming.
- ADR 0082 §9 is narrowed: a sale never grows after it is **paid**.

## Trigger

Revisit when a card or cash-on-delivery order must be adjusted, which needs a
second capture or a courier collecting a different amount.
