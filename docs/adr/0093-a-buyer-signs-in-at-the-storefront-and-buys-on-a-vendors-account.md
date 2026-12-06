# 93. A buyer signs in at the storefront, and buys on a vendor's account

- Status: Accepted
- Date: 2026-12-03
- Area: auth
- Read when: a storefront buyer signs in or buys on credit — the audience is the host's
- Revised: 2026-12-06 — §5: each order on `/account` opens its receipt through a one-time link the buyer's session mints and the storefront redeems in place ([ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) §6, #826)

## Context

[ADR 0088](0088-a-vendors-customer-a-price-list-and-a-credit-account.md) gave
a vendor customers with their own prices and a credit account, sold to at the
till. §7 left one thing out: the same customer buying **online** on that
account. Discussion #613 asks for it.

The storefront had no buyer identity at all.
[ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) chose
a receipt capability over an account on purpose: a buyer pays and leaves. A
credit account cannot work that way. Spending a vendor's credit is the
vendor's money, and the capability on a receipt proves only that someone
bought something once. It does not prove who is spending now.

Every sign-in in the fleet went through Zitadel to the back office
([ADR 0016](0016-zitadel-authenticates-r10c-authorizes.md)), and opened a
session in the user's default membership, acting as the role that membership
plays. A person who buys is not acting for any organization.

## Decision

### 1. One identity provider, two audiences

A sign-in has an **audience**: `office` (the back office) or `shop` (the
storefront). It is a closed set (`SignInAudiences` in `@r10c/business-ts-authn`).

- Each audience is its own Zitadel OIDC client over the same issuer and
  application. The two clients differ only in their redirect URI and
  post-logout URI, which are the configuration rows
  `zitadel / {office,shop}{RedirectUri,PostLogoutRedirectUri}`.
- Self-registration is the hosted login's, as before.
- The audience is fixed **by the host that mounts the routes**
  (`signInRoutesFor(audience)` in `@r10c/shells-next-auth`). It is never read
  from the request.
- auth-service stores the audience with the pending authorization's state. A
  callback uses only that stored value, so it cannot turn an office sign-in
  into a buyer session, or a buyer sign-in into an office one.

### 2. A shop session is a buyer, whatever else the person is

A `shop` sign-in opens a session with:

- the person's own party, written on first sight with a derived id;
- the platform-wide `customer` party role;
- **no organization** and **no entitlements**.

The role ladder gains `buyer` as its lowest rung, and it is never the
default. Its grants cover only the buyer's own records:

- the published vocabulary;
- their orders and checkout groups, which the order scope already narrows to
  their `partyId`;
- the three `sales-management:buyer-link` verbs.

A member of a vendor's staff who signs in at the shop is a buyer there.

In the local lab both origins are on `localhost`, so one set of session
cookies is shared between the two hosts. Two consequences follow:

- A session is a buyer's only when it holds `buyer` alone and acts for no
  organization (`isBuyerSession` in `authz-grants`). Party role does not
  decide it: an office account with no membership yet falls back to the same
  `customer` party role. An office session's wildcards cover the buyer-link
  grants, so the grant alone does not decide it either.
- The storefront treats only a `200` from `GET /api/buyer-link` as a signed-in
  buyer. sales-service answers an office session `403 buyerPartyMissing`, and
  the storefront shows it as signed out. The coordinator refuses an office
  session forwarded as `buyerToken` like a forged one.
- The back office shows a buyer's session a "store account" notice with a
  sign-out, never the workspace.

In the cloud, the two origins are separate hosts and keep separate cookies.

### 3. The link is the vendor's record

A vendor **invites** one of their customers to link a storefront account:

- `invite-buyer` mails a one-time token to the email on file.
- The customer keeps only the token's SHA-256 digest and its expiry,
  `customer.inviteValidHours` from now (72, seeded).

The buyer redeems the token at `/account/link`, signed in:

- The GET only shows the form and spends nothing. A form POST redeems it.
- Redeeming writes `partyId` on the customer in one conditional write on the
  digest and the expiry.
- Every bad case — a token this vendor never issued, one already spent, one
  expired — is the same refusal, `buyerInviteInvalid`. Telling them apart
  would tell a guesser which tokens were ever real.
- One customer per buyer per vendor, and one buyer per customer
  (`buyerAlreadyLinked`).

A control-plane store, `sales-buyer-link`, indexes `(partyId,
organizationId)` so a buyer's vendors can be listed without opening every
tenant database.

- It carries no terms.
- It is written **before** the record on a link and **after** it on an
  unlink. A crash can therefore leave an index row the record does not
  confirm, which every reader drops. It can never leave a link the index
  cannot find.
- A redemption whose link write loses a race puts the index row back to what
  the records say. Two invitations to one buyer, redeemed at once, leave the
  winner's row, not the loser's.

Either side may end the link: the vendor with `unlink-buyer`, the buyer from
Mi cuenta. The vendor's `unlink-buyer` also withdraws an invitation not yet
redeemed. A re-sent invitation is stored only once its mail is accepted, so a
re-send that fails leaves the earlier link working. What the buyer owes is still owed afterwards. The balance is the
account's, not the link's.

### 4. The coordinator verifies the buyer and prices the sale

A storefront start that pays a vendor `account` forwards the buyer's access
token as `buyerToken`. The coordinator then:

1. Verifies the token, and sets `buyerId` from its `partyId`. Any `buyerId`
   in the body is dropped, and the token itself is never journalled.
2. Reads `POST /api/customer-account/terms` from sales-service for each
   vendor paid on account. This is a crossing, with the vendor in
   `x-organization-id` and the party in the body.
3. Names that customer on the vendor's part of the sale (`customer` moved
   from the start onto `VendorPart`, so a till sale and a storefront sale
   carry it in one place).
4. Lowers each line to the customer's own price where that price is lower:
   the same rule `customerPriceOf` applies at the till.

A party with no link is refused `buyerNotLinked`. A line priced at the
customer's own price drops any volume tier the storefront stated: the tier no
longer priced it.

A repeated start is re-verified before the engine answers its key. A retry
whose buyer token expired, or whose buyer unlinked in between, is refused
even though the first start's flow runs. The seller facts and refusal checks
before it already behave the same way. The storefront's retry is the same
request a moment later, on the session it just read. Answering a replay
before re-verifying would need the flow engine to look a key up, which its
port does not offer.

The charge step is ADR 0088 §4's unchanged: a conditional `$inc` within the
limit. Two tills and a storefront meeting one limit therefore still cannot
all pass.

The review page offers the `account` tender only for a vendor the buyer is
linked to and holds credit at, with a line showing that credit. It shows the
published price; the coordinator's own price is what the order carries.

### 5. Mi cuenta

The storefront serves the signed-in buyer's own records:

- `/account`: their orders, and every vendor they buy from on account, with
  the balance and the credit there.
- `/account/credit/:vendorId`: their statement at one vendor, and the unlink.
- `/account/link`: the invitation landing page.

Each read is the buyer's own access token sent as a bearer to the owning
service. That service narrows the read to the verified party.

An order on `/account` opens its receipt: the buyer's session asks
order-service for a one-time access link to a group their party placed, and the
storefront redeems it at once, as a mailed link is redeemed. The receipt keeps
the capability as its one credential; opening re-keys it, so the browser that
checked out no longer reads it ([ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) §6).

## Consequences

- A storefront sign-in is a real account, so a buyer's personal data now
  lives on their party as well as on the receipts
  ([ADR 0076](0076-delivery-destination-buyer-contact-and-the-way-back.md) §4
  still governs the receipts).
- `marketplace-app:dev` starts sales-service: a review that offers the
  account tender and a Mi cuenta page both read it.
- ADR 0023's crossing rule is unchanged. A buyer token is identity, never a
  third way to name an organization: the coordinator still names the vendor
  through its own crossing.
- One residual: in the lab, signing in at one origin replaces the session at
  the other.
