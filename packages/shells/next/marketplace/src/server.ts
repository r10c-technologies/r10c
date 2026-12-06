// Server-only surface, published as `@r10c/shells-next-marketplace/server`.
//
// It stays a separate entry so Server Actions and anything touching
// `next/headers` are never reached through the client surface: stamped as
// client modules they would become client references and their server-only
// imports would fail. The library compiles per-file, so each module keeps its
// own `"use client"` (or keeps none, as almost everything here does) instead of
// inheriting a bundle-wide banner.
//
// The pages are not here: each route imports its own entry,
// `/routes/<route>`, because a page's server module ships every `'use client'`
// module it reaches, and through one barrel every page reached every other
// page's islands (#566). What stays is what a proxy, a route handler or a host
// composing its own page needs.

// The page frame and its loading state.
export * from './lib/pages/store-shell';
export * from './lib/pages/storefront-skeleton';

// Chrome and catalog pieces, for a host that wants to compose its own page.
export * from './lib/catalog/money';
export * from './lib/catalog/offering-grid';
export * from './lib/chrome/store-footer';
export * from './lib/chrome/store-header';
export * from './lib/media/image-hosts';

// Each route's `generateMetadata`, and the origin the layout resolves against.
export * from './lib/seo/page-metadata';

// Routing. `StoreLink` is a server component; `storePaths` is the one place a
// storefront URL is spelled out.
export * from './lib/routing/catalog-slug';
export * from './lib/routing/catalog-slug-exists';
export * from './lib/routing/paths';
export * from './lib/routing/store-link';

// Cart state and its mutations.
export * from './lib/cart/cart-actions';
export * from './lib/cart/cart-cookie';
export * from './lib/cart/cart-notice';
export * from './lib/cart/cart-state';
export * from './lib/cart/evidence-file';
