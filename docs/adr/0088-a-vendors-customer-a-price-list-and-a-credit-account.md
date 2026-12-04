# 88. A vendor's customer: a price list and a credit account

- Status: Accepted
- Date: 2026-11-30
- Revised: 2026-11-30 — customers are imported from a sheet, with what each
  already owed as an `opening` movement (§3, §8), and a statement is printed
  or mailed (§9); §7 loses both (#805, #806)
- Revised: 2026-12-01 by [ADR 0089](0089-a-return-is-its-own-record-and-a-deposit-is-credit-held.md) — a payment may exceed the balance,
  which is then credit held (§5); a return credits a sale on account and
  credit is paid back in cash (§3); §7 loses returns and deposits (#808, #809)
- Revised: 2026-12-02 by [ADR 0091](0091-interest-is-a-movement-and-a-reminder-is-a-claim.md) — interest and dunning are in: §7 no longer lists them.
- Revised: 2026-12-03 by [ADR 0093](0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md) — credit for a signed-in storefront buyer is in: a vendor invites a customer to link their storefront account, and the link carries no terms; §7 no longer lists it.
- Revised: 2026-12-03 — customers' own prices load from a sheet of NIT, SKU
  and price, each SKU resolved through the published projection, and a
  customer's list downloads as that sheet (§10); both imports run on
  entifix's sheet import (entifix ADR 0037); §7 is empty (#822)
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
- **`AccountMovement`** is append-only. Its `kind` is one of six, and its
  `amount` is signed as it moves the balance:

  | Kind              | What it records                                      | Balance |
  | ----------------- | ---------------------------------------------------- | ------- |
  | `charge`          | a sale on account                                    | up      |
  | `charge-reversal` | a charge whose checkout compensated before commit    | down    |
  | `payment`         | money paid on account at the counter                 | down    |
  | `opening`         | what was owed before this book, from a sheet (§8)    | up      |
  | `return-credit`   | goods from a sale on account brought back (ADR 0089) | down    |
  | `credit-refund`   | credit held, paid back in cash (ADR 0089 §6)         | up      |

  A balance below zero is credit the vendor holds for the customer.

- **The balance moves by `$inc`,** beside the movement that explains it, in one
  unit of work (ADR 0010).
- **A charge is a conditional write:** it matches only while
  `balance + amount <= creditLimit`. Two tills charging one customer at once
  cannot both pass the limit.
- **A refund of held credit is a conditional write too:** it matches only
  while `balance + amount <= 0`, so two tills cannot hand back the same credit.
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

A payment past what is owed is credit the customer holds — a deposit — which
the next sale on account draws first and the cashier can pay back in cash
(ADR 0089 §6).

The credit limit is the owner's decision: `set-credit-limit` is `admin` only.
A limit below the balance stops new charges and moves nothing.

### 6. The statement is one read

`GET /api/customer/:id/statement` answers the account, every movement and
`agingOf`. The aging buckets are 0–30, 31–60, 61–90 and over 90 days.

Every payment and reversal settles the **oldest** open charge first,
so the buckets sum to the balance. A payment never leaves an old debt standing
beside a cleared new one.

### 7. Not in this decision

Nothing remains. Every feature first listed here is decided: the import and
the statement in §8–§9, a customer's prices from a sheet in §10, returns and
deposits in ADR 0089, interest and reminders in ADR 0091, and a storefront
buyer's credit in ADR 0093.

### 8. Customers are imported from a sheet, with what each already owed

A hardware store moving off a paper notebook has dozens of credit customers
and a balance for each. Typing them one at a time is the demo that does not
happen, so customers load from a sheet, the way a catalog does
([ADR 0084](0084-a-catalog-import-is-a-record-and-a-row-is-one-unit-of-work.md)),
and every rule of that decision carries over — since #822 on entifix's sheet
import (entifix ADR 0037), the reader, the review and the row loop both
imports share, so neither keeps a copy:

- **The browser reads the sheet and sends rows.** `.csv` or `.xlsx`, through
  the one reader both imports share (`@r10c/utils-ts-sheet`). Headers are read
  in either locale, blind to case and accents. The service re-runs
  `customerRowRefusal` on every row and trusts nothing the preview said.
- **A row is one unit of work, claimed by `<Idempotency-Key>:<row>`.** The
  customer, its limit and its opening movement, with the balance it moves,
  commit together in `sales_<organizationId>` or none does. A resubmitted
  sheet answers each row it already wrote.
- **The import is a record.** `CustomerImport` lives in the `sales` store,
  its id is the request's key, it is written once under
  `customer-import:<id>`, and its `rejections` carry `errors` codes. It is
  append-only and carries no revision. `POST /api/customer-import/import` is
  an unbound verb, `sales-management:customer-import:import`, granted to the
  owner as `set-credit-limit` is. A sheet past `sales.importMaxRows` (500,
  seeded under `customer`) is refused whole.
- **A NIT or CUI decides between an update and a create.** A row whose tax id
  names one of the vendor's customers changes that customer's name, phone,
  email and limit — never its prices or its status. A row with none creates a
  consumidor final, refused `customerImportDuplicate` when the vendor or an
  earlier row already has the name. The claim is read before the name check,
  as ADR 0084 §6 measured.
- **An opening balance is the account's first line.** It is a movement of
  kind `opening`, dated by the sheet so the statement ages it rightly, and
  written only while the account has never moved (`version` 0), or the row is
  refused `customerOpeningAfterMovements`. It may exceed the limit: it records
  a debt that already exists, not a sale. Its day is written at noon UTC, so
  the date a sheet states is the date a statement shows in Guatemala.

The sheet's codes are the customer import's own (`customerImport*`): a
failure code names one failure, and the catalog's say "product".

### 9. A statement is printed, or mailed to the address on file

- **Printed:** the record page links to the statement laid out for paper, at
  `/sales/customer/:id/statement`, outside the back office's chrome. The
  browser prints it or saves it as PDF. The service generates no file: a
  stored document would carry a retention question (ADR 0081 §8) that a
  statement read live does not.
- **Mailed:** `send-statement` mails the statement to the customer's email
  on file — never to an address the request names, so the verb cannot send
  an account to anybody else. It is the cashier's, as a payment on account
  is, and edge-idempotent on its key, so a double click sends one mail. The
  mail carries the statement in its body, written in the vendor's language,
  and names the vendor as the storefront does (`published-vendor`, ADR 0061),
  or no one when that cannot be read. A customer with no email is refused
  `customerEmailMissing`.
- **sales-service mails through a `tech:smtp` cell of its own**
  (`@r10c/implementation-sales-management-smtp`), on `smtp.*` rows of its own
  that the cluster seed points at the same provider as order-service's.

### 10. A customer's own prices load from a sheet, and download as one

The vendor who imported dozens of customers then has to give some of them
their own price, product by product, and the `set-prices` form is one row at
a time. So prices load from a sheet of three columns — `NIT o CUI`, `SKU`,
`Precio` — on the same import, the same record and the same rules as §8:

- **The product is named by its SKU, resolved through the published
  projection.** A SKU is the vendor's own code (ADR 0084 §8), unique in one
  vendor's catalog, so the lookup always names the vendor:
  `PublishedPriceReader.bySku(vendorId, sku)`, the port the till and a sale on
  account already price through. It never reads the catalog's store, which is
  another slice's (ADR 0020). A SKU nobody publishes has no list price to beat
  and is refused `customerPricesInvalid`, as `set-prices` refuses it.
- **The customer is named by NIT or CUI**, normalized as §8 compares it. One
  the vendor does not have is refused `customerPriceCustomerUnknown`; a
  retired one `customerRetired`.
- **The price is scaled by the product's currency**, read in the locale the
  request names (`es` or `en`), since a sheet is typed by a person and its
  decimal separator is theirs. An empty cell takes the product off the list;
  an unreadable or non-positive one is refused `customerImportCellInvalid`.
  A list past `MAX_CUSTOMER_PRICES` is refused `customerPricesInvalid`.
- **A row is one unit**, claimed by `<Idempotency-Key>:<row>`: the customer's
  whole list as the row leaves it, written at the revision the row read it at
  (ADR 0079), so a list moved under it is refused `staleRevision` and never
  merged into. A repeated NIT and SKU in one sheet is refused
  `customerImportDuplicate` on the later row.
- **The record is a `CustomerImport` whose `sheet` is `prices`.** A price
  added counts as created; one changed or taken off as updated.
  `POST /api/customer-import/import-prices` is its own unbound verb,
  `sales-management:customer-import:import-prices`, granted to the owner as
  `set-prices` is — the import verb's grant does not reach it.
- **The list downloads as the sheet it loads from.** The `set-prices` form
  offers the customer's prices as a CSV in the person's locale, amounts
  written without grouping, so the file edits in a spreadsheet and loads back
  unchanged. A product published without a SKU cannot be named in a sheet and
  is left out of the file.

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
- An opening balance cannot be loaded onto an account that has moved. A
  vendor who started selling on account before importing records the older
  debt as a sale on account.
- sales-service now depends on Mailpit in the lab, as order-service does, and
  on marketplace-service for a statement's vendor name.

## Trigger

Revisit when a vendor asks to sell on account through the storefront, or when
receivables have to reach an accounting module.
