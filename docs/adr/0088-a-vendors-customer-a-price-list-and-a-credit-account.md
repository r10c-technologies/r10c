# 88. A vendor's customer: a price list and a credit account

- Status: Accepted
- Date: 2026-11-30
- Area: business
- Read when: selling to a named customer at their own price or on credit — a balance moves by the ledger alone

## Context

Hardware and leather-goods sellers asked for two things the platform did not
have (Discussion #613):

- **A price list per frequent customer.** A contractor who buys every week
  pays less than a walk-in.
- **A running account.** The same contractor takes goods now and pays at the
  end of the month, sometimes in parts.

The platform knew only two kinds of buyer:

- the storefront buyer, a platform-plane `PartyRole 'customer'`;
- the walk-in at a counter, who is just a `buyerTax` on the fiscal document.

Neither is a record the vendor keeps, and neither can owe anything.

## Decision

### 1. A customer is the vendor's tenant record, in the sales store

`Customer` lives in `sales-management`, in the `sales` store: tenant plane,
one `sales_<organizationId>` database per vendor.

- **It is SID's Customer, a PartyRole subclass, but it belongs to the
  vendor.** One person can be a customer of two vendors on different terms, and
  neither vendor may read the other's terms. So the record is never linked to
  the platform-plane `PartyRole`.
- **It joins the domain that sells.** A new domain sharing the `sales` store
  would be a multi-domain binding (ADR 0020). A domain with a store of its own
  would put the counter sale and its customer in two slices.
- **ODA:** TMF629 Customer and TMF666 Account Management. The domain's ODA
  value is still `null`, as it is for every sales entity.
- **It is never deleted.** Every order and account line names the customer, so
  one the vendor stops dealing with is saved `retired`. A retired customer
  takes no sale and no price list, and still pays what they owe.

### 2. A price list is a composition, written by a verb

`Customer.prices` holds one `{ offeringId, amount }` row per product, at most 200. The amount is in the product's own currency, for its own `pricePer`.

- **Only `set-prices` writes it.** The verb checks every row against the
  published projection: a product nobody publishes, or another vendor's, is
  refused `customerPricesInvalid`.
- **A customer pays the lower price.** The rule is `customerPriceOf`: the
  customer's row applies only where it is lower than what the quantity reaches
  on the list or its volume tiers (ADR 0082 §8). A customer's terms are never
  worse than a walk-in's buying the same quantity.
- **The order line says where its price came from:** `priceSource` is `list`,
  `tier` or `customer`. The order copies the customer as `customerId` and
  `customerName`, because the order is platform plane and cannot dereference a
  tenant record. Neither member is announced on `order.*` (ADR 0068).
- **The customer's NIT documents the sale** when the till gave none.

### 3. An account is a balance moved only by a ledger

- **`CustomerAccount`** (id = the customer's) holds `balance`, `creditLimit`,
  `currency` and `version`. It is read-only over HTTP, like a stock item.
- **`AccountMovement`** is append-only. Its `kind` is one of four, and its
  `amount` is signed as it moves the balance:

  | Kind              | What it records                                   | Balance |
  | ----------------- | ------------------------------------------------- | ------- |
  | `charge`          | a sale on account                                 | up      |
  | `charge-reversal` | a charge whose checkout compensated before commit | down    |
  | `payment`         | money paid on account at the counter              | down    |

- **The balance moves by `$inc`,** beside the movement that explains it, in one
  unit of work (ADR 0010).
- **A charge is a conditional write:** it matches only while
  `balance + amount <= creditLimit`. Two tills charging one customer at once
  cannot both pass the limit.
- **A payment is a conditional write too:** it matches only while the balance
  covers it.
- **A reversal carries an id derived from the charge it undoes**
  (`<chargeId>:reversal`). A unique index makes it happen once, whatever races
  it.
- **The account's currency is fixed** by its first limit. A movement in
  another currency is refused `accountCurrencyMismatch`.
- **Nothing is announced:** no slice subscribes to a customer's account
  (ADR 0068). An accounting module that needs receivables adds the event when
  it joins (ADR 0078 §4).

### 4. A sale on account is a counter checkout with a charge and no capture

`account` joins the counter's tenders and `OrderTenders`. It requires a named
customer and a counter channel; `CheckoutStart` refuses it anywhere else.

The checkout composes it like this:

1. **place:** `stock.reserve`, `order.write`, then
   **`sales.charge-account@1`**. The charge is a compensatable crossing into
   sales-service. Over the limit it is refused `creditLimitExceeded`, before the
   commit point, so the flow undoes the holds and the order.
   Its compensation reverses the charge, and answers `200` when there is
   nothing to reverse.
2. **pay:** `flow.commit@1`. `paysNow` is false, so there is no capture.
3. **fulfil:** `stock.convert`, then **`payment.record-account@1`**, then
   `order.confirm`, `order.mark-dispatched` and `order.close`.
   `payment.record-account@1` records an `account` payment for the order, its
   provider reference the charge's movement id. Its `payment.captured` is what
   marks the order paid, gets it certified (FEL) like any confirmed order, and
   lets settlement fold it.

Settlement charges the vendor the cut only (`collectedBy: 'vendor'`), as it
does for every counter sale. **A receivable the vendor carries is money the
vendor holds,** from the platform's side: the platform never holds the
customer's debt, and the vendor owes the platform its commission on the sale
whether or not the customer has paid yet.

**A sale on account is never cancelled.** A counter sale closes `fulfilled`
inside its own flow, and an order is cancelled only from `paid` or `confirmed`,
so no account movement undoes a sale that was made. Goods a customer brings
back are a return, a feature of its own (§7).

sales-service therefore takes a crossing token **inbound** for the first time:
its own `service.token`, which is the coordinator's `participant.salesToken`
and the cluster's `sales-crossing-token`. Every other route still takes a
session and no token.

### 5. A payment on account is the cashier's verb

`record-payment` is session-guarded and granted to `user` and `admin`. It
moves the ledger directly, with no flow (same store), and is idempotent on the
till's key.

**It refuses more than the balance** (`paymentExceedsBalance`). There is no
advance credit in v1: money paid ahead is a deposit, and a deposit is a
different promise.

The credit limit is the owner's decision: `set-credit-limit` is `admin` only.
A limit below the balance stops new charges and moves nothing.

### 6. The statement is one read

`GET /api/customer/:id/statement` answers the account, every movement and
`agingOf`. The aging buckets are 0–30, 31–60, 61–90 and over 90 days.

Every payment and reversal settles the **oldest** open charge first,
so the buckets sum to the balance. A payment never leaves an old debt standing
beside a cleared new one.

### 7. Not in this decision

These are features of their own, each recorded on Discussion #613:

- returns: crediting an account for goods a customer brings back;
- credit for a signed-in storefront buyer;
- interest and dunning;
- a customer import sheet;
- a statement as PDF or mail;
- advance payments (deposits).

## Consequences

- A sale on account commits at `flow.commit` after a compensatable charge,
  and records its payment after the commit point, so that step must roll
  forward when payment-service is away. That depends on entifix's slip
  grammar 3 (entifix #356): a technical failure after the pivot waits on a
  durable clock and is dispatched again, and strands once `stepBoundMs` is
  spent. ADR 0067's dial table gains `runBoundMs` for one run's bound.
- The fleet's crossing permissions grow by a pair: the charge and its
  reversal. sales-service joins the participants and gets a breaker of its
  own.
- A `CustomerAccount` balance is never written by a save. A future editor that
  "corrects" a balance must append a movement instead.

## Trigger

Revisit when a vendor asks to sell on account through the storefront, or when
receivables have to reach an accounting module.
