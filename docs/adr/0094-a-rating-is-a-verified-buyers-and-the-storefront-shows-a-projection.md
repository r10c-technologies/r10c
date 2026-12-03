# 94. A rating is a verified buyer's, and the storefront shows a projection

- Status: Accepted
- Date: 2026-12-03
- Area: business
- Read when: a buyer rates a product — only the receipt's holder rates

## Context

Discussion #622 asks for product ratings. On a marketplace, a rating is only
worth what proves the rater bought the product. A free-text review also needs
moderation, which nobody here does.

## Decision

### 1. Stars per line, by the receipt's holder

A rating is one to five stars on one offering of one **delivered** vendor
order. There is no text.

- It is written by `POST /api/product-order/:id/buyer-rating`, on the
  receipt's capability (the nonce whose digest the checkout group holds), with
  no session.
- Only whoever holds the receipt can rate, and only an order in `fulfilled`
  can be rated (`orderNotRatable` otherwise).
- An offering the order does not carry is refused `ratingLineUnknown`.
- Rating a line again replaces the earlier rating.

A route for a signed-in buyer was considered and left out. The receipt
already proves the purchase, and a second credential on the same verb would
be two ways to reach one write.

### 2. The order store keeps the rating; the event carries it

`ProductRating` is a plain record in the `order` store, keyed
`<orderId>:<offeringId>`.

- Each save bumps its version.
- Each save emits `order.rated` from the order outbox in the same unit, at
  that version, with aggregate `product-rating`.
- The event's audience is the vendor alone. It names the order, the offering,
  the vendor and the stars, and no buyer.

### 3. The marketplace folds it into the order-signals projection

marketplace-service already projected the order store for learned
suggestions ([ADR 0087](0087-a-suggestion-is-authored-or-learned.md)).
`@r10c/slices` holds a slice to one projection per source store, so that
projection is widened and renamed `order-signals`. It now holds:

- the affinity pairs;
- each offering's sum and count of stars;
- each order line's last folded rating and version.

A fold:

- is claimed in the inbox;
- is ordered on the event's version, so a rating that arrives late never
  replaces a newer one;
- moves the sum by the difference and leaves the count, when it replaces a
  rating;
- writes the sum and count with `$inc` only
  ([ADR 0010](0010-stock-ledger-reservations-and-concurrency.md)).

### 4. Shown past a minimum

`GET /api/offering-rating?ids=` is public. It answers only offerings rated at
least `marketplace / ratingsMinCount` times (3, seeded): one rating shown
alone is one buyer's opinion presented as everyone's.

The product page shows the average and the count under the name, and every
product card shows them too. The cards' ratings are read once for the whole
grid, beside the sellers' names. Each read is a hint inside the page's cache:
a failed read shows no line, and never marks the grid as failed.

## Consequences

- A buyer who loses the receipt cookie can no longer rate that order.
