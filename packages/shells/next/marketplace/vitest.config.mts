import { defineEntifixTest } from '../../../../vitest.shared.mjs';

export default defineEntifixTest({
  name: '@r10c/shells-next-marketplace',
  root: import.meta.dirname,
  environment: 'jsdom',
  // The storefront's components are React **server** components, most of them
  // `async`. This runner is plain jsdom + SWC with no RSC support, so rendering
  // one is not a coverage problem to solve but something the setup genuinely
  // cannot do — and `cart-actions`/`cart-cookie` reach for `next/headers`,
  // which only exists inside a request. All of it is covered end to end by
  // `marketplace-app-e2e`, which drives the real production build in a browser.
  //
  // Everything the gate can reach — the cart's wire format, the price
  // formatting, the queries (over msw, through the real REST adapters), the
  // paths, and the one client island — stays at 100%.
  coverageExclude: [
    '**/lib/pages/**',
    '**/lib/chrome/**',
    '**/lib/catalog/offering-grid.tsx',
    // The failed-read notice: a server component like the grid, rendered by
    // `marketplace-app-e2e`'s catalog-unavailable journey.
    '**/lib/catalog/catalog-unavailable.tsx',
    // The search composition: an async server component like the grid. Its
    // decisions are the codec's and the facets', covered at 100% in
    // `marketplace-catalog/next`; this file wires them to the page.
    '**/lib/catalog/offering-listing.tsx',
    // The "bought together" strips (ADR 0087): async server components
    // composing cell reads through the module-level runner, like the listing.
    // What they decide is `boughtTogether` (covered in marketplace-catalog),
    // `companions-read.ts` (covered here) and the cell reads; the storefront
    // e2e drives the strips.
    '**/lib/catalog/bought-together.tsx',
    // Each route's entry (#566): re-exports of a page and its metadata,
    // which are excluded or covered where they are written.
    '**/routes/**',
    // A product page's reads and each route's metadata: compositions of cell
    // reads through the module-level runner, like the pages. What they decide
    // is pure and covered here (`page-metadata`, `product-json-ld`); that they
    // reach the page is `marketplace-app-e2e`'s metadata journeys.
    '**/lib/catalog/product-read.ts',
    // A seller's read (#675), composed the same way: one cell read through
    // the module-level runner; the seller page's e2e journeys drive it.
    '**/lib/catalog/seller-read.ts',
    '**/lib/seo/route-metadata.ts',
    // The proxy's lookup, composed the same way; its memo and its path parsing
    // are `catalog-slug.ts`, covered here, and the 404 it produces is e2e's.
    '**/lib/routing/catalog-slug-exists.ts',
    '**/lib/routing/store-link.tsx',
    '**/lib/cart/cart-cookie.ts',
    '**/lib/cart/cart-actions.ts',
    // The listing's add notice: an async server component reading the query,
    // like the pages. What it decides is `cart-notice.ts`, covered here, and
    // `marketplace-app-e2e` drives it.
    '**/lib/cart/added-notice.tsx',
    // Same reason as `cart-cookie`: one `cookies()` read and nothing else. Its
    // parsing — which is the part with decisions in it — lives in
    // `receipt-state.ts` and is covered directly.
    '**/lib/cart/receipt-cookie.ts',
    // Same reason as `cart-actions`: a `'use server'` module that reads
    // `cookies()` and ends in a `redirect`, neither of which exists outside a
    // request. The decision it contains — whether a cancel may be offered at
    // all — is `cancel-window.ts`, which is covered directly.
    '**/lib/cart/cancel-action.ts',
    // Server actions over `cookies()` and `redirect`, like the cancel above:
    // what they decide lives in covered modules beside them, and the
    // storefront e2e drives the actions themselves.
    '**/lib/cart/checkout-action.ts',
    // The review's delivery form: a client island over `placeOrder`, a
    // `'use server'` action, so rendering it here would import `next/headers`.
    // What it decides is `delivery-contact.ts`, covered here, and
    // `marketplace-app-e2e` submits it, with script on (#725 owns script off).
    '**/lib/cart/delivery-form.tsx',
    // The cart's reads — one `cookies()` read and the cell reads, composed
    // like the pages. What is decided from them is `priced-cart-state.ts`,
    // covered here.
    '**/lib/cart/priced-cart.ts',
    '**/lib/cart/settle-action.ts',
    // The access link's redemption and the receipt write it shares with the
    // settle above: `fetch`, `cookies()` and `redirect`, like the actions
    // here. What they decide is `access-redemption.ts` and `receipt-state.ts`,
    // covered here; `marketplace-app-e2e` redeems a link end to end.
    '**/lib/cart/access-action.ts',
    // The redemption both access paths share — a mailed link and Mi cuenta's
    // opened receipt (#826): `fetch`, `cookies()` and `redirect`, like the
    // action it was lifted from. What it decides is `redeemedGroup`, covered.
    '**/lib/cart/access-redeem.ts',
    // Mi cuenta's session read and its two actions (ADR 0093): `cookies()`,
    // `fetch` and `redirect`, like the actions above. What they decide is
    // `buyer-accounts.ts` and `account-reads.ts`, covered here; the storefront
    // e2e signs a buyer in and drives them.
    '**/lib/account/buyer-session.ts',
    '**/lib/account/account-actions.ts',
    // The lookup's action: one `fetch` and a `redirect`, deciding nothing —
    // its answer is the same whatever happened. `marketplace-app-e2e` posts it.
    '**/lib/cart/find-action.ts',
    '**/lib/cart/receipt-write.ts',
    '**/lib/cart/settle-cancel-action.ts',
    '**/lib/cart/flow-ticket-cookie.ts',
    '**/lib/cart/cancel-ticket-cookie.ts',
    // A buyer's return request and its withdrawal (ADR 0090 §2): `'use
    // server'` actions over `cookies()` and `redirect`, like the cancel above.
    // What they decide is `return-request-lines.ts` and
    // `return-request-outcome.ts`, covered here; `marketplace-app-e2e` posts
    // both.
    '**/lib/cart/return-request-action.ts',
    // A buyer's answer to a seller's adjustment (ADR 0092 §3), the same shape:
    // what it decides is `adjustment-outcome.ts`, covered here.
    '**/lib/cart/adjustment-action.ts',
    // The adjustment flow's settle, like the cancellation's: a `fetch` over
    // the receipt's cookie, deciding nothing `settle-decision.ts` does not.
    '**/lib/cart/settle-adjustment-action.ts',
    // A buyer's rating (ADR 0094), the same shape: what it decides is
    // `rating-outcome.ts`, covered here.
    '**/lib/cart/rating-action.ts',
    // The receipt upload and its read-back (ADR 0081 §6): a `'use server'`
    // action over `cookies()` and `redirect`, and the route's proxy over the
    // same cookie, like the cancel above. What they decide is
    // `evidence-outcome.ts` and `receipt-state.ts`, covered here.
    '**/lib/cart/evidence-action.ts',
    '**/lib/cart/evidence-file.ts',
  ],
});
