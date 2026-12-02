# 91. Interest is a movement, and a reminder is a claim

- Status: Accepted
- Date: 2026-12-02
- Area: business
- Read when: a balance grows by itself or a customer is chased by mail — interest posts once a month, and a reminder is claimed before it is sent

## Context

[ADR 0088](0088-a-vendors-customer-a-price-list-and-a-credit-account.md) gave a
vendor's customer a credit account: charges, payments, a statement aged in
buckets from each charge's date. §7 left interest and dunning out
(Discussion #613). A hardware store selling on account to builders has two
needs it covers by hand today: overdue money costs the customer something,
and someone has to remember to chase it.

Two facts shape the answer:

- a balance moves by the ledger alone, `$inc` with a movement beside it
  (ADR 0088 §3). Interest added by rewriting a balance would be the first
  write to break that;
- nothing is announced about an account, so whatever chases it runs inside
  sales-service, over its own tenant databases.

## Decision

### 1. A customer has terms and a rate

`Customer` gains `paymentTermDays` and `interestRatePerMonth`, in basis points
(`150` is 1.5 % a month). A new customer takes `customer.defaultTermDays` (30)
and `0`, which charges no interest. Both are edited on the customer's ordinary
save.

### 2. Overdue is measured from the due date

A debit falls due `paymentTermDays` after it was recorded. `overdueOf` walks
the movements as `agingOf` does, oldest debit settled first, and sums what of
each debit is still open past its due date. The statement shows it beside the
buckets, which keep counting from each charge's date.

### 3. Interest is a movement, posted once per month

A new debit kind, `interest`. Once a calendar month has closed, its interest
is `roundHalfUp(overdue × rate / 10 000)` on what was overdue at the close,
posted with the derived id `<customerId>:interest:<YYYY-MM>`. The id's unique
index makes a second post a replay, so the sweep can run any number of times
and on any number of replicas. Interest itself falls due by the same terms
and so can earn interest the month after; that is the vendor's rate, stated
on the customer.

### 4. A waiver is the only way down

`waive-interest` is a verb on `sales-management:customer:waive-interest`,
granted to `admin` only, as `set-credit-limit` is. It appends an
`interest-waiver` credit, one conditional write: the waived total may not
exceed the interest charged (`interestWaiverExceedsInterest`).

### 5. A reminder is claimed before it is sent

A customer with an email, `dunning` on, and anything overdue is mailed a
reminder at most once per `customer.dunningIntervalDays` (7). The sweep first
moves `CustomerAccount.remindedAt` with a conditional write on the value it
read, and mails only if it won; a mail that fails is logged by the shell and
the next interval sends another. A duplicate costs one extra mail; a lost one
costs a week, which is why the claim comes first.

The mail goes through the statement's `tech:smtp` cell, in the vendor's name,
to the address on file.

### 6. One sweep does both

`sales.receivablesSweepMs` (a minute, seeded) drives one sweep that walks every
`sales_<organizationId>` database, posting interest then reminding, one
customer per unit. A failure in one customer never stops the others.

## Consequences

- Two movement kinds, `interest` (debit) and `interest-waiver` (credit); the
  statement, its print and its mail show both and an overdue total.
- `CustomerLedger` gains `postInterest` and `waiveInterest`, both in the
  contract suite every ledger runs.
- Four configuration rows: `customer.defaultTermDays`,
  `customer.dunningIntervalDays`, `sales.receivablesSweepMs`, and the mail
  copy in the catalogs.

## Trigger

Revisit when a jurisdiction caps the rate, when interest must be invoiced, or
when a reminder must go by another channel than mail.
